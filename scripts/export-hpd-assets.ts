import { DatabaseSync } from "node:sqlite"
import { mkdirSync, writeFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { stagingDatabasePath } from "./staging-export.ts"

// Export a complete, immutable release alongside the Worker. Older D1 pins stay readable.
const [root, id] = process.argv.slice(2)
if (!root || !id || !/^[a-f0-9]{64}$/.test(id))
  throw new Error("Expected D1 persistence directory and HPD snapshot ID")
const db = new DatabaseSync(stagingDatabasePath(root, "hpd_releases"), { readOnly: true })
const record = db.prepare("SELECT manifest FROM hpd_releases WHERE snapshot=?").get(id)
const manifest = JSON.parse(String(record?.manifest))
if (manifest.transformVersion !== 4 || manifest.snapshotId !== id)
  throw new Error("Expected HPD v4")
const output = "apps/api/dist/public/hpd-history"
mkdirSync(output)
const links = db.prepare(`SELECT bin,building,status,coalesce(excluded,0) AS excludedBinConflicts
 FROM hpd_buildings LEFT JOIN hpd_conflicts USING(snapshot,building) WHERE snapshot=? ORDER BY bin`)
const history = db.prepare(
  "SELECT payload FROM hpd_history WHERE snapshot=? AND building=? ORDER BY part",
)
const parts = Array.from({ length: 2048 }, () => [] as string[])
let registered = 0,
  rows = 0
for (const item of links.iterate(id)) {
  const { bin, ...link } = item
  const events = history.all(id, link.building!)
  rows += events.length
  registered++
  const idx = Number(bin) % parts.length
  parts[idx]!.push(
    `{"bin":"${bin}","link":${JSON.stringify(link)},"history":[${events.map((e) => e.payload).join(",")}]}`,
  )
}
if (registered !== manifest.stats.registered || rows !== manifest.stats.parts)
  throw new Error("Incomplete HPD asset export")
for (const [index, part] of parts.entries()) {
  const data = `[${part.join(",")}]`
  if (data.length > 16000000) throw new Error("HPD shard exceeds memory budget")
  writeFileSync(`${output}/${index}.bin`, gzipSync(data, { level: 3 }))
}
writeFileSync(`${output}/manifest.json`, String(record!.manifest))
console.log({ registered, rows, id })
