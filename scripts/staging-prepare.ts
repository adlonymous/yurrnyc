import { mkdirSync, writeFileSync, statSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { gunzipSync } from "node:zlib"
import { neighborhoodLayers } from "../apps/api/src/neighborhood-layers.ts"
import { importNycAddresses } from "./address-import.ts"
import { importHpdHistory } from "./hpd-import.ts"
import { initializeInspections, importCityInspections } from "./inspection-import.ts"
import { importNeighborhood } from "./neighborhood-import.ts"
import { importProperties } from "./property-import.ts"
import { importVectorMap } from "./import-vector-map.ts"
import { importServiceRequests } from "./service-request-import.ts"
import {
  stagingBuildDigest,
  stagingDatabasePath,
  createStagingRuntime,
  exportStagingArchive,
  exportStagingTables,
  stagingDigest,
  stagingRoot,
  stagingTables,
} from "./staging-export.ts"

process.umask(0o077)
const input = process.env.STAGING_SOURCES
if (!input) throw new Error("STAGING_SOURCES must contain reviewed, complete extracts")
const map = "apps/api/dist/public/nyc"
for (const layer of ["streets", "buildings"]) {
  const keys: unknown = JSON.parse(readFileSync(join(map, `${layer}.json`), "utf8"))
  if (!Array.isArray(keys) || !keys.length) throw new Error("Staging basemap index missing")
  for (const key of keys) {
    if (!/^-?\d+_-?\d+$/.test(key)) throw new Error("Invalid staging basemap key")
    const bytes = readFileSync(join(map, `${layer}-${key}.bin`))
    if (bytes.length > 25 * 1024 * 1024 || !JSON.parse(gunzipSync(bytes).toString()).length)
      throw new Error("Invalid staging basemap tile")
  }
}
if (
  !JSON.parse(gunzipSync(readFileSync(join(map, "land.bin"))).toString()).length ||
  !JSON.parse(readFileSync(join(map, "build.json"), "utf8")).generatedAt
)
  throw new Error("Missing staging basemap metadata")
mkdirSync(".alchemy", { recursive: true })
mkdirSync(stagingRoot)
const d1Persist = join(stagingRoot, "runtime", "d1")
const runtime = createStagingRuntime(join(stagingRoot, "runtime"))
async function ingest() {
  if (process.env.NYC_VECTOR_DIR) await importVectorMap(runtime)
  await initializeInspections(runtime)
  await importCityInspections(runtime, join(input!, "inspections"))
  await importNycAddresses(runtime, join(input!, "addresses"))
  await importHpdHistory(runtime, join(input!, "hpd"))
  await importServiceRequests(runtime, join(input!, "311"))
  await importProperties(runtime, join(input!, "properties"))
  const layers = {
    ...(await importNeighborhood(runtime, join(input!, "places"))),
    ...(await importNeighborhood(runtime, join(input!, "streets"))),
  }
  if (!neighborhoodLayers.every((layer) => layers[layer]))
    throw new Error("Missing staging neighborhood layers")
  return exportStagingArchive(runtime, stagingRoot)
}
const objects = await ingest().finally(() => runtime.dispose())
const path = stagingDatabasePath(d1Persist, "inspection_releases")
if (statSync(path).size > 8_000_000_000) throw new Error("Staging D1 size budget exceeded")
const db = new DatabaseSync(path, { readOnly: true })
const { counts, files } = exportStagingTables(db, stagingTables(), stagingRoot)
db.close()
const sql = []
for (const name of files) sql.push({ name, sha256: await stagingDigest(join(stagingRoot, name)) })
const manifest = join(stagingRoot, "manifest.json")
writeFileSync(
  manifest,
  JSON.stringify({ build: await stagingBuildDigest(), counts, sql, objects }),
  { flag: "wx" },
)
console.log({
  counts,
  objects: objects.length,
  files: files.length,
  release: await stagingDigest(manifest),
})
