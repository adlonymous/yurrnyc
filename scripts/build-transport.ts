import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { gzipSync, gunzipSync } from "node:zlib"
import { parse } from "csv-parse/sync"
import { buildTransitRoutes } from "./build-transit-routes.ts"
import type { LayerInventory, LayerPoint } from "../apps/api/src/map-layers.ts"

const root = "apps/api/dist/public/nyc"
const dir = `${root}/transport`
const index = JSON.parse(readFileSync(`${root}/layers/index.json`, "utf8")) as LayerInventory
const params = new URLSearchParams({
  $select:
    "stop_id,stop_name,latitude,longitude,route_short_name,route_long_name,valid_from,valid_to",
  $where: "valid_from='2026-11-16T00:00:00.000' AND boarding='1' AND revenue_stop='1'",
  $order: "stop_id,route_short_name,:id",
  $limit: "50000",
})
const url = `https://data.ny.gov/resource/2ucp-7wg5.csv?${params}`
const input = process.env.MTA_BUS_CSV
  ? readFileSync(process.env.MTA_BUS_CSV)
  : Buffer.from(await (await fetch(url)).arrayBuffer())
const snapshot = createHash("sha256").update(input).digest("hex")
if (snapshot !== "963a7feb67bfc70a02edbf9d3eeafa30487141bcf766a6a20f2ffeb653f5342f")
  throw new Error("MTA bus inventory changed; review snapshot")
const stops = new Map<string, { lat: number; lng: number; name: string; routes: Set<string> }>()
for (const r of parse(input, { columns: true }) as {
  latitude: string
  longitude: string
  stop_id: string
  stop_name: string
  route_short_name: string
  route_long_name: string
}[]) {
  const lat = Number(r.latitude),
    lng = Number(r.longitude)
  if (!Number.isFinite(lat + lng) || !r.stop_id || !r.route_short_name || !r.stop_name)
    throw new Error("Invalid MTA bus stop")
  const stop = stops.get(r.stop_id) ?? { lat, lng, name: r.stop_name, routes: new Set<string>() }
  if (stop.lat !== lat || stop.lng !== lng) throw new Error("Conflicting MTA bus stop coordinates")
  stop.routes.add(r.route_short_name + (/shuttle/i.test(r.route_long_name) ? " (shuttle)" : ""))
  stops.set(r.stop_id, stop)
}
if (stops.size !== 13388) throw new Error("Incomplete MTA bus stops")
mkdirSync(dir, { recursive: true })
function write(name: string, rows: unknown) {
  writeFileSync(`${dir}/${name}.bin`, gzipSync(JSON.stringify(rows)))
}
function read(name: string) {
  return JSON.parse(gunzipSync(readFileSync(`${root}/${name}.bin`)).toString())
}
write(
  "bus",
  [...stops].map(([id, s]) => [
    s.lat,
    s.lng,
    "",
    `${s.name} · ${[...s.routes].join(", ")}`,
    `2ucp-7wg5 · ${id}`,
  ]),
)
write(
  "transit",
  index.transit.tiles.flatMap((tile) => read(`layers/transit/${tile}`)),
)
// Match sign orientation to a nearby road segment. The short stroke is a symbol, never a regulatory extent.
type Coord = [number, number]
type Segment = [number, number, number, number, string]
const segments = new Map<string, Segment[]>()
const cells = (x: number, y: number) => `${Math.floor(x / 60)}:${Math.floor(y / 60)}`
const normalize = (name: string) =>
  name
    .toUpperCase()
    .replace(/\b(EAST|WEST|NORTH|SOUTH)\b/g, (s) => s[0]!)
    .replace(
      /\b(STREET|AVENUE|ROAD|BOULEVARD|PLACE|DRIVE)\b/g,
      (s) =>
        ({ STREET: "ST", AVENUE: "AVE", ROAD: "RD", BOULEVARD: "BLVD", PLACE: "PL", DRIVE: "DR" })[
          s
        ]!,
    )
    .replace(/\s+/g, " ")
const seen = new Set<number>()
for (const tile of JSON.parse(readFileSync(`${root}/streets.json`, "utf8"))) {
  for (const [id, kind, name, , lines] of read(`streets-${tile}`) as [
    number,
    string,
    string,
    number,
    Coord[][],
  ][]) {
    if (kind !== "road" || seen.has(id)) continue
    seen.add(id)
    for (const line of lines)
      for (let i = 1; i < line.length; i++) {
        const [a, b] = line[i - 1]!,
          [c, d] = line[i]!
        const x = a * 84500,
          y = b * 111100,
          dx = (c - a) * 84500,
          dy = (d - b) * 111100
        if (!dx && !dy) continue
        const segment: Segment = [x, y, dx, dy, normalize(name)]
        const steps = Math.ceil(Math.hypot(dx, dy) / 30)
        for (let j = 0; j <= steps; j++) {
          const key = cells(x + (dx * j) / steps, y + (dy * j) / steps)
          const bucket = segments.get(key) ?? []
          if (bucket.at(-1) !== segment) bucket.push(segment)
          segments.set(key, bucket)
        }
      }
  }
}
function angle([lat, lng, , title]: LayerPoint) {
  const x = lng * 84500,
    y = lat * 111100,
    street = normalize(title.split(" · ")[2] ?? "")
  let best = Infinity,
    result: number | null = null
  for (const i of [-60, 0, 60])
    for (const j of [-60, 0, 60]) {
      for (const [a, b, dx, dy, name] of segments.get(cells(x + i, y + j)) ?? []) {
        const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)))
        const dist = Math.hypot(x - a - t * dx, y - b - t * dy)
        const score = dist + (name === street ? 0 : 15)
        if (dist <= 32 && score < best) {
          best = score
          result = Math.round(Math.atan2(dy, dx) * 10000) / 10000
        }
      }
    }
  return result
}
let matched = 0,
  omitted = 0
for (const tile of index.parking.tiles) {
  const rows: unknown[] = []
  for (const row of read(`layers/parking/${tile}`) as LayerPoint[]) {
    const bearing = angle(row)
    if (bearing === null) {
      omitted++
      continue
    }
    rows.push([...row, bearing])
    matched++
  }
  write(tile, rows)
}
const bus = {
  snapshot,
  url,
  tiles: ["bus"],
  records: stops.size,
  note: "MTA boarding stops · Nov 16, 2026 – Jan 2, 2027 schedule. Service may change.",
}
const [busRoutes, subwayRoutes] = await Promise.all([
  buildTransitRoutes(dir, "busRoutes"),
  buildTransitRoutes(dir, "subwayRoutes"),
])
writeFileSync(
  `${dir}/index.json`,
  JSON.stringify({
    busRoutes,
    subwayRoutes,
    bus,
    transit: index.transit,
    parking: { ...index.parking, matched, omitted },
  }),
)
console.log({ bus: stops.size, entrances: index.transit.records, matched, omitted })
