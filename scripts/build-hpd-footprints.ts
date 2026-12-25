import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs"
import { gunzipSync, gzipSync } from "node:zlib"
import { footprintCounts, type FootprintCounts } from "../apps/api/src/hpd-footprints.ts"
import type { HpdEvent } from "../apps/api/src/hpd-events.ts"

// Read the private, pinned v4 archive locally. Publish only building-level counts.
const root = "apps/api/dist/public"
const nyc = `${root}/nyc`
const archive = `${root}/hpd-history`
const manifest = JSON.parse(readFileSync(`${archive}/manifest.json`, "utf8"))
const vector = JSON.parse(readFileSync(`${nyc}/vector.json`, "utf8"))
const windows = ["2025-12-01", "2026-06-01", "2026-09-01", "2026-11-01"]
const end = "2026-12-01"
if (
  manifest.transformVersion !== 4 ||
  manifest.fromInclusive > windows[0]! ||
  manifest.toExclusive < end ||
  JSON.stringify(vector.sources) !==
    JSON.stringify(JSON.parse(readFileSync(`${nyc}/build.json`, "utf8")))
)
  throw new Error("HPD footprint release or date coverage mismatch")
function unpack(path: string) {
  return JSON.parse(gunzipSync(readFileSync(path)).toString())
}
const footprints = new Set<string>()
for (const key of JSON.parse(readFileSync(`${nyc}/buildings.json`, "utf8"))) {
  for (const [, , bin] of unpack(`${nyc}/buildings-${key}.bin`)) {
    if (/^[1-5]\d{6}$/.test(bin) && !bin.endsWith("000000")) footprints.add(bin)
  }
}
type Entry = { bin: string; link: { excludedBinConflicts: number }; history: HpdEvent[][] }
const periods = windows.map(() => [] as FootprintCounts[])
let registered = 0,
  parts = 0,
  ambiguous = 0,
  unmapped = 0
for (let i = 0; i < 2048; i++) {
  const entries: Entry[] = unpack(`${archive}/${i}.bin`)
  const seen = new Set<string>(),
    duplicates = new Set<string>()
  for (const { bin, history } of entries) {
    if (Number(bin) % 2048 !== i) throw new Error("HPD footprint shard mismatch")
    if (seen.has(bin)) duplicates.add(bin)
    seen.add(bin)
    registered++
    parts += history.length
  }
  for (const { bin, link, history } of entries) {
    if (duplicates.has(bin)) {
      ambiguous++
      continue
    }
    if (!footprints.has(bin)) {
      unmapped++
      continue
    }
    const events = history.flat()
    for (const [j, start] of windows.entries())
      periods[j]!.push(footprintCounts(bin, events, start, end, link.excludedBinConflicts))
  }
}
if (
  registered !== manifest.stats.registered ||
  parts !== manifest.stats.parts ||
  !periods[0]?.length
)
  throw new Error("Incomplete HPD footprint export")
const out = `${nyc}/hpd-footprints`
mkdirSync(out, { recursive: true })
const metadata = {
  version: 1,
  snapshot: manifest.snapshotId,
  geometry: vector.sha256,
  end,
  registered,
  ambiguous,
  unmapped,
  covered: periods[0].length,
}
for (const [i, start] of windows.entries()) {
  const rows = periods[i]!.sort((a, b) => a[0] - b[0])
  const bytes = gzipSync(JSON.stringify({ ...metadata, start, rows }))
  if (bytes.length > 25 * 1024 * 1024) throw new Error("HPD footprint asset exceeds upload limit")
  const file = `${out}/${start}.bin`
  writeFileSync(`${file}.tmp`, bytes)
  renameSync(`${file}.tmp`, file)
  console.log(start, bytes.length, "bytes")
}
writeFileSync(`${out}/manifest.json`, JSON.stringify({ ...metadata, windows }))
console.log(metadata)
