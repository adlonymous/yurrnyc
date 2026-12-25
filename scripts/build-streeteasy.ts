import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { createHash } from "node:crypto"
import { gzipSync, gunzipSync } from "node:zlib"
import { unzipSync } from "fflate"
import { parse } from "csv-parse/sync"
import { exportMarketHistory } from "./streeteasy-history.ts"
import { rentalCuts } from "../apps/api/src/streeteasy-history.ts"
import {
  blendBoundaryRents,
  rentBedrooms,
  rentMercator,
  type RentArea,
  type RentRelease,
} from "../apps/api/src/streeteasy-rent.ts"

const sources = {
  reports: [
    "https://cdn-charts.streeteasy.com/Master%20Report.zip",
    "54a0bd99ed173495178fa62d4d77aea7226878d3cfa32ec5b0a2a02574e99b61",
  ],
  areas: [
    "https://cdn-charts.streeteasy.com/chart/v2/data/neighbs.json",
    "1f5e678757f9c91a0c9d7d875c33ecb7596813f0a140ecc02459e22aaf996804",
  ],
  land: ["/nyc/land.bin", "1a963a2d6d62e1c5da4cd4a0208480c10af5779c8976f12e8110e87dd4ee9c85"],
} as const
const root = "apps/api/dist/public"
const out = `${root}/nyc/streeteasy`
const month = "2026-11"
async function input(key: keyof typeof sources, file: string) {
  const [url, digest] = sources[key]
  const dir = process.env.STREETEASY_INPUTS
  const data =
    key === "land"
      ? readFileSync(root + url)
      : dir
        ? readFileSync(`${dir}/${file}`)
        : Buffer.from(await (await fetch(url)).arrayBuffer())
  if (createHash("sha256").update(data).digest("hex") !== digest)
    throw new Error(`StreetEasy input changed: ${key}. Review pins and coverage.`)
  return data
}
const [archive, geometry, land] = await Promise.all([
  input("reports", "streeteasy.zip"),
  input("areas", "se-areas.json"),
  input("land", ""),
])
const reports = unzipSync(archive)
const cuts = rentalCuts
const medians = cuts.map((cut, index) => {
  const files = unzipSync(reports[`medianAskingRent_${cut}.zip`]!)
  const rows = parse(Object.values(files)[0]!, { columns: true }) as Record<string, string>[]
  const values = new Map<string, number>()
  for (const row of rows) {
    if (row.areaType !== "neighborhood" || !row[month]) continue
    const id = `${row.Borough}:${row.areaName}`,
      price = Number(row[month])
    if (values.has(id) || !Number.isFinite(price) || price <= 0)
      throw new Error(`Invalid StreetEasy rent ${id}`)
    values.set(id, price)
  }
  if (values.size !== [163, 115, 144, 144, 139][index])
    throw new Error(`Incomplete StreetEasy report: ${cut}`)
  return values
})

type Point = [number, number]
type Geometry = { arcs: number[][]; properties: { name: string; Borough: string } }
const topology = JSON.parse(geometry.toString()) as {
  arcs: Point[][]
  transform: { scale: Point; translate: Point }
  objects: { neighbs: { geometries: Geometry[] } }
}
const {
  scale: [sx, sy],
  translate: [tx, ty],
} = topology.transform
const arcs = topology.arcs.map((arc) => {
  let x = 0,
    y = 0
  return arc.map(([dx, dy]): Point => [(x += dx) * sx + tx, (y += dy) * sy + ty])
})
const bounds: RentRelease["bounds"] = [-74.27, 40.47, -73.68, 40.93]
const [west, south, east, north] = bounds,
  top = rentMercator(north)
const width = 2560,
  height = Math.ceil((width * (top - rentMercator(south))) / (east - west))
// Even-odd scan conversion at pixel centers avoids antialias gaps between adjacent polygons.
function rasterize(grid: Uint8Array, rings: Point[][], id: number) {
  const lines = new Map<number, number[]>()
  for (const ring of rings) {
    const points = ring.map(([lon, lat]): Point => [
      ((lon - west) * width) / (east - west),
      ((top - rentMercator(lat)) * height) / (top - rentMercator(south)),
    ])
    let [x, y] = points.at(-1)!
    for (const [u, v] of points) {
      for (
        let row = Math.max(0, Math.ceil(Math.min(y, v) - 0.5));
        row < height && row + 0.5 < Math.max(y, v);
        row++
      ) {
        const hits = lines.get(row) ?? []
        hits.push(Math.ceil(x + ((row + 0.5 - y) * (u - x)) / (v - y) - 0.5))
        lines.set(row, hits)
      }
      x = u
      y = v
    }
  }
  for (const [row, hits] of lines) {
    hits.sort((a, b) => a - b)
    for (let i = 0; i < hits.length; i += 2) {
      const start = Math.max(0, hits[i]!),
        end = Math.min(width, hits[i + 1]!)
      if (end > start) grid.fill(id, row * width + start, row * width + end)
    }
  }
}
const mask = new Uint8Array(width * height),
  ids = new Uint8Array(mask.length)
for (const rings of JSON.parse(gunzipSync(land).toString())) rasterize(mask, rings, 1)
const areas: RentArea[] = [],
  owners = arcs.map(() => new Set<number>())
const seen = new Set<string>()
for (const {
  arcs: shape,
  properties: { name, Borough: borough },
} of topology.objects.neighbs.geometries) {
  const key = `${borough}:${name}`
  if (seen.has(key) || areas.length >= 255) throw new Error("Invalid StreetEasy geometry inventory")
  seen.add(key)
  const id = areas.push({
    name,
    borough,
    medians: medians.map((values) => values.get(key) ?? null),
  })
  const rings = shape.map((ring) =>
    ring.flatMap((ref) => {
      const index = ref < 0 ? ~ref : ref
      owners[index]!.add(id)
      return ref < 0 ? arcs[index]!.toReversed() : arcs[index]!
    }),
  )
  rasterize(ids, rings, id)
}
for (let i = 0; i < ids.length; i++) if (!mask[i]) ids[i] = 0
const covered = new Set(ids)
const adjacent = Array.from({ length: areas.length + 1 }, () => new Set<number>())
for (const members of owners)
  if (members.size === 2) {
    const [a, b] = [...members]
    adjacent[a!]!.add(b!)
    adjacent[b!]!.add(a!)
  }
mkdirSync(out, { recursive: true })
exportMarketHistory(reports, out, month, sources.reports, seen)
for (const [k, key] of Object.keys(rentBedrooms).entries()) {
  const prices = [0, ...areas.map((area) => area.medians[k] ?? 0)]
  if (prices.filter((price, i) => price && covered.has(i)).length !== medians[k]!.size)
    throw new Error(`Unmapped StreetEasy rents: ${key}`)
  const field = blendBoundaryRents(ids, width, prices, adjacent)
  const colors = Uint8Array.from(field, (v) =>
    v ? 1 + Math.round(254 * Math.min(1, Math.max(0, (v - 1500) / 6000))) : 0,
  )
  writeFileSync(`${out}/${key}.bin`, gzipSync(colors))
  console.log(key, medians[k]!.size)
}
writeFileSync(`${out}/areas.bin`, gzipSync(ids))
const release: RentRelease = { month, width, height, bounds, areas }
writeFileSync(
  `${out}/release.json`,
  JSON.stringify({ ...release, sources, cuts, adjacent: adjacent.map((set) => [...set]) }),
)
