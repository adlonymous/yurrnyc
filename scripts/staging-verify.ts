import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { stagingDigest, stagingRoot } from "./staging-export.ts"
import { readStagingManifest, stagingAmenitiesQuery } from "./staging-reconcile.ts"

// Exercise the complete restore without writing to a live binding or the source database.
process.umask(0o077)
const digest = await stagingDigest(join(stagingRoot, "manifest.json"))
process.env.STAGING_RELEASE ??= digest
const { manifest, importFiles, amenities } = await readStagingManifest(
  `staging-${digest.slice(0, 16)}`,
)
const vectorManifest = "apps/api/dist/public/nyc/vector.json"
const parts = manifest.objects.filter((object) => object.key.startsWith("map/"))
if (parts.length || existsSync(vectorManifest)) {
  const { sha256 } = JSON.parse(readFileSync(vectorManifest, "utf8"))
  const archive = createHash("sha256")
  for (let index = 0; index < parts.length; index++) {
    const part = parts.find((object) => object.key === `map/${sha256}/${index}`)
    if (!part || part.chunks.length !== 1 || part.chunks[0] !== part.sha256)
      throw new Error("Missing staging vector part")
    archive.update(readFileSync(join(stagingRoot, "archive", part.sha256)))
  }
  if (!parts.length || archive.digest("hex") !== sha256)
    throw new Error("Staging PMTiles digest mismatch")
}
for (const object of manifest.objects) {
  const original = createHash("sha256")
  for (const chunk of object.chunks) {
    const bytes = readFileSync(join(stagingRoot, "archive", chunk))
    if (createHash("sha256").update(bytes).digest("hex") !== chunk)
      throw new Error("Staging restore chunk corrupted")
    original.update(bytes)
  }
  if (original.digest("hex") !== object.sha256) throw new Error("Staging restore object corrupted")
}
const scratch = mkdtempSync(".alchemy/restore-")
try {
  const db = new DatabaseSync(join(scratch, "restore.sqlite"))
  try {
    for (const file of readdirSync("apps/api/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort())
      db.exec(readFileSync(join("apps/api/migrations", file), "utf8"))
    for (const path of importFiles) db.exec(`BEGIN;\n${readFileSync(path, "utf8")}\nCOMMIT;`)
    for (const [table, expected] of Object.entries(manifest.counts)) {
      if (db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n !== expected)
        throw new Error(`Staging restore count mismatch: ${table}`)
    }
    const row = db.prepare(stagingAmenitiesQuery).get()
    if (row?.snapshot !== amenities.key.split("/")[1] || row?.digest !== amenities.sha256)
      throw new Error("Staging restore amenities snapshot mismatch")
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw new Error("Staging restore integrity check failed")
    console.log("Verified local staging restore", digest)
  } finally {
    db.close()
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
