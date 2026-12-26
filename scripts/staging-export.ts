import { createHash } from "node:crypto"
import {
  createReadStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
} from "node:fs"
import { join } from "node:path"
import { DatabaseSync, type SQLOutputValue } from "node:sqlite"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

/** Keep SQL and source data out of the Worker asset tree and Git. */
export const stagingRoot = ".alchemy/private-candidate"

/** Miniflare 5 uses one persistence root across both resource kinds. */
export function createStagingRuntime(root: string) {
  return new Miniflare({
    ...convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script: "export default {fetch(){return new Response(null,{status:403})}}",
      d1Databases: ["INSPECTIONS"],
      r2Buckets: ["SNAPSHOTS"],
      compatibilityDate: "2026-12-01",
    }),
    resourcePersistencePath: root,
  })
}

/** Exclude Miniflare metadata databases by checking the application schema after shutdown. */
export function stagingDatabasePath(root: string, table: string) {
  const matches = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => {
    if (!file.endsWith(".sqlite")) return false
    const db = new DatabaseSync(join(root, file), { readOnly: true })
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
    } finally {
      db.close()
    }
  })
  if (matches.length !== 1)
    throw new Error("Expected exactly one persisted Miniflare application database")
  return join(root, matches[0]!)
}

/** Stream the digest even for large extract files. */
export async function stagingDigest(path: string) {
  const hash = createHash("sha256")
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest("hex")
}

/** Pin the bundle, generated basemap, migrations and deployment boundary together. */
export async function stagingBuildDigest() {
  const hash = createHash("sha256")
  const files = [
    "alchemy.run.ts",
    "scripts/staging-worker.mjs",
    "scripts/staging-gateway.mjs",
    "pnpm-lock.yaml",
    "scripts/staging-gate.ts",
    "scripts/staging-export.ts",
    "scripts/staging-reconcile.ts",
    "scripts/staging-promotion.ts",
  ]
  for (const directory of ["apps/api/dist", "apps/api/migrations"]) {
    for (const name of readdirSync(directory, { recursive: true, encoding: "utf8" })) {
      const path = join(directory, name)
      const stat = lstatSync(path)
      if (stat.isDirectory()) continue
      if (!stat.isFile() || stat.size > 25 * 1024 * 1024)
        throw new Error("Unsupported staging build file")
      files.push(path)
    }
  }
  for (const path of files.sort()) hash.update(`${path}\0${await stagingDigest(path)}\n`)
  return hash.digest("hex")
}

function literal(value: SQLOutputValue) {
  if (value === null) return "NULL"
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value !== "string" || value.includes("\0"))
    throw new Error("Unsupported staging SQL value")
  return `'${value.replaceAll("'", "''")}'`
}

/** Emit bounded statements even when an individual D1 cell exceeds the SQL text limit. */
export function exportStagingTables(db: DatabaseSync, tables: string[], directory: string) {
  const counts: Record<string, number> = {}
  const files: string[] = []
  let sql = "",
    bytes = 0,
    total = 0
  function flush() {
    if (!sql) return
    const name = `rows-${String(files.length).padStart(5, "0")}.sql`
    writeFileSync(join(directory, name), sql, { flag: "wx", mode: 0o600 })
    files.push(name)
    sql = ""
    bytes = 0
  }
  function append(statement: string) {
    const length = Buffer.byteLength(statement) + 2
    if (length > 96000) throw new Error("Staging SQL exceeds statement budget")
    total += length
    if (total > 8_000_000_000) throw new Error("Staging import exceeds SQL budget")
    bytes += length
    sql += `${statement};\n`
    if (bytes >= 32_000_000) flush()
  }
  for (const table of tables) {
    if (!/^[a-z][a-z0-9_]*$/.test(table)) throw new Error("Unexpected staging table")
    const prefix = `INSERT OR REPLACE INTO ${table} VALUES `
    let batch = "",
      size = prefix.length,
      count = 0
    function finishBatch() {
      if (batch) append(prefix + batch)
      batch = ""
      size = prefix.length
    }
    for (const row of db.prepare(`SELECT * FROM ${table}`).iterate()) {
      count++
      const values = Object.values(row)
      const tuple = `(${values.map(literal).join(",")})`
      const length = Buffer.byteLength(tuple) + 1
      if (length + size > 90000) finishBatch()
      if (length > 89000) {
        // A D1 file import may span connections. Keep the scratch row within one file.
        if (bytes > 24_000_000) flush()
        append("CREATE TABLE IF NOT EXISTS staging_parts (part INTEGER PRIMARY KEY, data BLOB)")
        append("DELETE FROM staging_parts")
        const columns = values.map((value, index) => {
          if (typeof value !== "string" || Buffer.byteLength(value) < 8000) return literal(value)
          const data = Buffer.from(value)
          for (let i = 0; i < data.length; i += 40000)
            append(
              `INSERT INTO staging_parts VALUES(${index},X'${data.subarray(i, i + 40000).toString("hex")}') ON CONFLICT(part) DO UPDATE SET data=CAST(data || excluded.data AS BLOB)`,
            )
          return `(SELECT CAST(data AS TEXT) FROM staging_parts WHERE part=${index})`
        })
        append(`${prefix}(${columns.join(",")})`)
        append("DROP TABLE staging_parts")
      } else {
        batch += (batch ? "," : "") + tuple
        size += length
      }
    }
    finishBatch()
    if (
      table.endsWith("_releases") &&
      (table === "neighborhood_releases" ? count < 1 : count !== 1)
    )
      throw new Error(`Incomplete staging release: ${table}`)
    counts[table] = count
  }
  flush()
  return { counts, files }
}

/** Archive Miniflare R2 objects by digest, splitting oversized extracts for the REST API. */
export async function exportStagingArchive(runtime: Miniflare, directory: string) {
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const objects = []
  let cursor: string | undefined,
    total = 0,
    parts = 0
  mkdirSync(join(directory, "archive"), { mode: 0o700 })
  do {
    const list = await bucket.list(cursor ? { cursor } : {})
    for (const item of list.objects) {
      const chunks: string[] = []
      const hash = createHash("sha256")
      if (!item.size || (total += item.size) > 12_000_000_000)
        throw new Error("Staging archive size outside budget")
      const limit = 64 * 1024 * 1024
      for (let offset = 0; offset < item.size; offset += limit) {
        if (++parts > 450) throw new Error("Staging archive request budget exceeded")
        const length = Math.min(limit, item.size - offset)
        const object = await bucket.get(item.key, { range: { offset, length } })
        if (!object || !("arrayBuffer" in object) || object.etag !== item.etag)
          throw new Error("Staging source changed")
        const data = Buffer.from(await object.arrayBuffer())
        if (data.length !== length) throw new Error("Staging archive truncated")
        hash.update(data)
        const digest = createHash("sha256").update(data).digest("hex")
        writeFileSync(join(directory, "archive", digest), data, { mode: 0o600 })
        chunks.push(digest)
      }
      const sha256 = hash.digest("hex")
      if (item.checksums.sha256 && Buffer.from(item.checksums.sha256).toString("hex") !== sha256)
        throw new Error("Staging archive checksum mismatch")
      objects.push({ key: item.key, sha256, chunks })
    }
    cursor = list.truncated ? list.cursor : undefined
  } while (cursor)
  if (!objects.length) throw new Error("Empty staging archive")
  return objects
}

/** Derive allowed tables from reviewed migrations, excluding Miniflare system tables. */
export function stagingTables() {
  const schema = new DatabaseSync(":memory:")
  try {
    for (const file of readdirSync("apps/api/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort())
      schema.exec(readFileSync(join("apps/api/migrations", file), "utf8"))
    return schema
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name LIKE '%_releases',name",
      )
      .all()
      .map((row) => String(row.name))
  } finally {
    schema.close()
  }
}
