import { mkdir, writeFile } from "node:fs/promises"
import { gzipSync } from "node:zlib"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { buildStreetOverview } from "./street-overview.ts"

type Coord = [number, number]
type Area = { coordinates: Coord[][][] }
type Road = {
  the_geom?: { coordinates: Coord[][] }
  stname_label?: string
  streetwidth?: string
  rw_type?: string
}
const root = process.env.NYC_BASEMAP_OUTPUT ?? "apps/api/dist/public/nyc"
await mkdir(root, { recursive: true })
const inputs: { url: string; sha256: string; retrievedAt: string }[] = []
async function load<T>(id: string, select: string, limit: number, where?: string) {
  const url = new URL(`https://data.cityofnewyork.us/resource/${id}.json`)
  url.searchParams.set("$select", select)
  url.searchParams.set("$limit", String(limit))
  if (where) url.searchParams.set("$where", where)
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
  if (!response.ok) throw new Error(`Basemap source ${id}: ${response.status}`)
  const bytes = await response.text()
  inputs.push({
    url: url.href,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    retrievedAt: new Date().toISOString(),
  })
  const result = JSON.parse(bytes) as T[]
  if (!result.length || result.length >= limit) throw new Error(`Incomplete basemap source ${id}`)
  console.log(id, result.length)
  return result
}
const save = (name: string, data: unknown) =>
  writeFile(join(root, `${name}.bin`), gzipSync(JSON.stringify(data)))
const rounded = (points: Coord[]) => points.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])
const blocks = new Map<string, unknown[]>()
function add(points: Coord[], record: unknown) {
  let w = Infinity,
    e = -Infinity,
    n = -Infinity,
    s = Infinity
  for (const [x, y] of points) {
    w = Math.min(w, x)
    e = Math.max(e, x)
    s = Math.min(s, y)
    n = Math.max(n, y)
  }
  for (let i = Math.floor(w * 50); i <= Math.floor(e * 50); i++)
    for (let j = Math.floor(s * 50); j <= Math.floor(n * 50); j++) {
      const key = `${i}_${j}`
      if (!blocks.has(key)) blocks.set(key, [])
      blocks.get(key)!.push(record)
    }
}
const [land, parks, roads] = await Promise.all([
  load<{ the_geom: Area }>("gthc-hcne", "the_geom", 10),
  load<{ multipolygon?: Area; signname?: string }>(
    "enfh-gkve",
    "multipolygon,signname",
    5000,
    "retired=false",
  ),
  load<Road>("inkn-q76z", "the_geom,stname_label,streetwidth,rw_type", 200000),
])
await save(
  "land",
  land.flatMap((r) => r.the_geom.coordinates.map((p) => p.map(rounded))),
)
let id = 0
for (const park of parks)
  for (const shape of park.multipolygon?.coordinates ?? [])
    add(shape[0]!, [id++, "park", park.signname ?? "", 0, shape.map(rounded)])
for (const r of roads)
  for (const line of r.the_geom?.coordinates ?? [])
    add(line, [id++, "road", r.stname_label ?? "", Number(r.streetwidth) || 12, [rounded(line)]])
async function flush(layer: string) {
  for (const [key, items] of blocks) await save(`${layer}-${key}`, items)
  await writeFile(join(root, `${layer}.json`), JSON.stringify([...blocks.keys()]))
  blocks.clear()
}
await flush("streets")
await buildStreetOverview(root)
if (!process.argv.includes("--streets-only")) {
  for (const borough of [2, 1, 3, 4, 5]) {
    const data = await load<{ the_geom?: Area; bin: string; doitt_id: string }>(
      "5zhs-2jue",
      "the_geom,bin,doitt_id",
      500000,
      `bin between ${borough}000000 and ${borough}999999`,
    )
    for (const building of data)
      for (const shape of building.the_geom?.coordinates ?? [])
        add(shape[0]!, [id++, "building", building.bin, 0, shape.map(rounded), building.doitt_id])
  }
  await flush("buildings")
}
await writeFile(
  join(root, "build.json"),
  JSON.stringify({
    generatedAt: new Date().toISOString(),
    inputs,
    sources: [
      "gthc-hcne",
      "inkn-q76z",
      "enfh-gkve",
      ...(process.argv.includes("--streets-only") ? [] : ["5zhs-2jue"]),
    ],
  }),
)
