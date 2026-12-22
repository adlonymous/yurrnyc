import { createHash } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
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
