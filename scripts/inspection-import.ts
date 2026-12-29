import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import type { Miniflare } from "miniflare"
import {
  inspectionCell,
  inspectionResultCounts,
  inInspectionBounds,
  validInspectionDate,
  type InspectionGroup,
  type InspectionResult,
} from "../apps/api/src/inspection-grid.ts"

type SourceFile = {
  name: string
  csv: Buffer
  fromInclusive: string
  toExclusive: string
  receipt?: { rows: number; retrievedAt: string }
}
const legacyColumns = ":id,latitude,longitude,inspection_date"
const resultColumns = `${legacyColumns},result`
const resultLabels = inspectionResultCounts()
function isInspectionResult(value: string | undefined): value is InspectionResult {
  return value !== undefined && Object.hasOwn(resultLabels, value)
}
type ImportTarget = Pick<Miniflare, "getD1Database" | "getR2Bucket">
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")

/** Five consecutive NYC local years with DOHMH inspection results and usable coordinates. */
export function inspectionSlices() {
  return Array.from({ length: 5 }, (_, i) => {
    const year = 2021 + i
    const fromInclusive = `${year}-12-01`,
      toExclusive = `${year + 1}-12-01`
    return {
      dataset: "p937-wjvj",
      fields: resultColumns,
      file: `results-${year}.csv`,
      id: ":id",
      where: `inspection_date >= '${fromInclusive}' and inspection_date < '${toExclusive}' and latitude between 40.45 and 40.95 and longitude between -74.30 and -73.65`,
      fromInclusive,
      toExclusive,
    }
  })
}

/** Bootstrap the local D1 schema before accepting requests. Only manifests are visible releases. */
export async function initializeInspections(runtime: ImportTarget) {
  const db = await runtime.getD1Database("INSPECTIONS")
  await db.exec(readFileSync("apps/api/migrations/0001_inspection_releases.sql", "utf8"))
  await db.exec(readFileSync("apps/api/migrations/0002_nyc_addresses.sql", "utf8"))
  await db.exec(readFileSync("apps/api/migrations/0003_hpd_history.sql", "utf8"))
  await db.exec(readFileSync("apps/api/migrations/0004_service_requests.sql", "utf8"))
  await db.exec(readFileSync("apps/api/migrations/0005_address_search.sql", "utf8"))
  await db.exec(
    readFileSync("apps/api/migrations/0006_properties.sql", "utf8")
      .replace(/\s+/g, " ")
      .replaceAll("; ", ";\n"),
  )
  await db.exec(readFileSync("apps/api/migrations/0007_neighborhood.sql", "utf8"))
  await db.exec(readFileSync("apps/api/migrations/0008_address_street.sql", "utf8"))
}

/** Validate a complete extract, archive it, then publish with one D1 statement. */
export async function publishInspections(
  runtime: ImportTarget,
  files: SourceFile[],
  expectedRows: number,
) {
  if (!files.length || expectedRows < 1)
    throw new Error("Inspection release requires nonempty input")
  const cells = new Map<string, Map<string, InspectionGroup>>()
  const ids = new Set<string>()
  let columns: string | undefined
  const sources = files.map(({ name, csv, fromInclusive, toExclusive, receipt }, i) => {
    if (
      !validInspectionDate(fromInclusive) ||
      !validInspectionDate(toExclusive) ||
      fromInclusive >= toExclusive ||
      (i > 0 && files[i - 1]!.toExclusive !== fromInclusive)
    )
      throw new Error("Inspection source period invalid")
    const rows: string[][] = parse(csv)
    const header = rows.shift()
    const schema = header?.join(",")
    if (
      (schema !== legacyColumns && schema !== resultColumns) ||
      header?.length !== schema.split(",").length ||
      (columns && columns !== schema) ||
      (receipt && schema !== resultColumns)
    )
      throw new Error(`Inspection schema mismatch: ${name}`)
    columns = schema
    if (!rows.length) throw new Error("Inspection slice empty")
    if (receipt && rows.length !== receipt.rows)
      throw new Error(`Inspection slice count mismatch: ${name}`)
    for (const [id, latitude, longitude, date, result] of rows) {
      const lat = Number(latitude),
        lon = Number(longitude)
      if (
        !id?.trim() ||
        ids.has(id) ||
        !inInspectionBounds(lat, lon) ||
        !date ||
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?$/.test(date) ||
        !validInspectionDate(date.slice(0, 10)) ||
        date < fromInclusive ||
        date >= toExclusive
      )
        throw new Error("Inspection row invalid or duplicated")
      ids.add(id)
      const key = inspectionCell(lat, lon),
        position = `${lat},${lon}`
      if (!cells.has(key)) cells.set(key, new Map())
      const groups = cells.get(key)!
      if (!groups.has(position)) groups.set(position, [lat, lon, []])
      const events = groups.get(position)![2]
      if (schema === legacyColumns) events.push([id, date])
      else if (isInspectionResult(result)) events.push([id, date, result])
      else throw new Error(`Inspection result invalid: ${name}`)
    }
    return {
      name,
      fromInclusive,
      toExclusive,
      sha256: sha256(csv),
      rows: rows.length,
      retrievedAt: receipt?.retrievedAt,
    }
  })
  if (ids.size !== expectedRows) throw new Error("Inspection source count mismatch")
  const metadata = {
    dataset: "p937-wjvj",
    url: "https://data.cityofnewyork.us/resource/p937-wjvj.json",
    transformVersion: columns === resultColumns ? 2 : 1,
    timezone: "America/New_York",
    fromInclusive: sources[0]!.fromInclusive,
    toExclusive: sources.at(-1)!.toExclusive,
    sources,
    rows: ids.size,
    cells: cells.size,
  }
  const snapshotId = sha256(JSON.stringify(metadata))
  const db = await runtime.getD1Database("INSPECTIONS")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  const published = await db
    .prepare("SELECT snapshot FROM inspection_releases WHERE snapshot=?")
    .bind(snapshotId)
    .first()
  if (published) return snapshotId
  for (const [i, file] of files.entries()) {
    await bucket.put(`inspections/${snapshotId}/${i}.csv`, file.csv, { sha256: sources[i]!.sha256 })
  }
  const insert = db.prepare("INSERT OR IGNORE INTO inspection_cells VALUES (?,?,?)")
  const entries = [...cells]
  for (let i = 0; i < entries.length; i += 25) {
    await db.batch(
      entries.slice(i, i + 25).map(([key, groups]) => {
        const payload = JSON.stringify([...groups.values()])
        if (Buffer.byteLength(payload) > 1_900_000)
          throw new Error("Inspection cell exceeds storage budget")
        return insert.bind(snapshotId, key, payload)
      }),
    )
  }
  const manifest = JSON.stringify({ ...metadata, snapshotId, importedAt: new Date().toISOString() })
  await db
    .prepare(
      "INSERT OR IGNORE INTO inspection_releases(snapshot,manifest) SELECT ?,? WHERE (SELECT count(*) FROM inspection_cells WHERE snapshot=?)=?",
    )
    .bind(snapshotId, manifest, snapshotId, cells.size)
    .run()
  if (
    !(await db
      .prepare("SELECT snapshot FROM inspection_releases WHERE snapshot=?")
      .bind(snapshotId)
      .first())
  )
    throw new Error("Inspection publication incomplete")
  return snapshotId
}

/** Accept a complete DOHMH download or the original checksum-pinned five-file release. */
export function importCityInspections(runtime: ImportTarget, directory: string) {
  const manifest = join(directory, "manifest.json")
  if (existsSync(manifest)) {
    const receipts: { file: string; rows: number; retrievedAt: string; sha256: string }[] =
      JSON.parse(readFileSync(manifest, "utf8"))
    const slices = inspectionSlices()
    if (!Array.isArray(receipts) || receipts.length !== slices.length)
      throw new Error("Inspection source manifest incomplete")
    const files = slices.map(({ file: name, fromInclusive, toExclusive }, i) => {
      const receipt = receipts[i]
      if (
        !receipt ||
        receipt.file !== name ||
        !Number.isSafeInteger(receipt.rows) ||
        receipt.rows < 1 ||
        typeof receipt.retrievedAt !== "string" ||
        !Number.isFinite(Date.parse(receipt.retrievedAt))
      )
        throw new Error(`Inspection source manifest invalid: ${name}`)
      const csv = readFileSync(join(directory, name))
      if (sha256(csv) !== receipt.sha256) throw new Error(`Inspection extract changed: ${name}`)
      return { name, csv, fromInclusive, toExclusive, receipt }
    })
    return publishInspections(
      runtime,
      files,
      files.reduce((sum, file) => sum + file.receipt.rows, 0),
    )
  }
  const checksums = [
    "ee759c2f6d04e2934b27b5457b551dc5616e8d65639817bf48edd9a029bee495",
    "da15a0751e9d26e2aff8f714f734b3dd6c159b007fc2a664971afd08c64395e3",
    "32e20b9e05bd3b0d6e543150db4bb1921a957020b909f14f7ac2876652349381",
    "c684913ae9cea440fae096b274b01effd4ce4a48e1de121e48a0c1b0a60188c2",
    "4386f38dc2c9b96be4ac5a785d0378f86d067f8fad75a880b2a7bef68c598d7a",
  ]
  return publishInspections(
    runtime,
    checksums.map((checksum, i) => {
      const year = 2021 + i,
        name = `${year}.csv`,
        csv = readFileSync(join(directory, name))
      if (sha256(csv) !== checksum) throw new Error(`Inspection extract changed: ${name}`)
      return { name, csv, fromInclusive: `${year}-12-01`, toExclusive: `${year + 1}-12-01` }
    }),
    1109871,
  )
}
