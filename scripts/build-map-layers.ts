import { DatabaseSync } from "node:sqlite"
import { mkdirSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { stagingDatabasePath } from "./staging-export.ts"
import { serviceLayers } from "../apps/api/src/service-locations.ts"
import {
  mapLayers,
  mobilityLayers,
  cellsPerDegree,
  tilesPerDegree,
  type LayerInventory,
  type MapLayer,
  type LayerPoint,
} from "../apps/api/src/map-layers.ts"
import type { NeighborhoodRecord, NeighborhoodLayer } from "../apps/api/src/neighborhood-layers.ts"
import type { HpdEvent } from "../apps/api/src/hpd-events.ts"
import type { ServiceRequest } from "../apps/api/src/service-requests.ts"

// Build from a stopped, fully imported local runtime. No address queries or browser history.
const root = process.env.NYC_LAYER_RUNTIME
if (!root) throw new Error("NYC_LAYER_RUNTIME must point to a restored NYC runtime")
const db = new DatabaseSync(stagingDatabasePath(`${root}/d1`, "address_points"), { readOnly: true })
const out = "apps/api/dist/public/nyc/layers"
const temp = `.alchemy/layers-${process.pid}`
mkdirSync(temp, { recursive: true })
const inventory = {} as LayerInventory
function snapshot(table: string) {
  const rows = db.prepare(`SELECT snapshot FROM ${table}_releases`).all()
  if (rows.length !== 1) throw new Error(`Expected one ${table} release`)
  return String(rows[0]!.snapshot)
}
function write(path: string, data: unknown) {
  const bytes = gzipSync(JSON.stringify(data), { level: 3 })
  if (bytes.length > 25 * 1024 * 1024) throw new Error(`Oversize layer tile ${path}`)
  writeFileSync(`${temp}/${path}.bin`, bytes)
}
function layer(id: MapLayer, snapshot: string, note: string) {
  const tiles = new Map<string, LayerPoint[]>()
  const grid = new Map<number, number[]>()
  let records = 0
  return {
    add(lat: number, lng: number, date: string, title: string, source: string) {
      if (date && (date < "2025-12-01" || date >= "2026-12-01")) return
      const month = date ? Number(date.slice(5, 7)) % 12 : 0
      const y = Math.floor(lat * cellsPerDegree),
        x = Math.floor(lng * cellsPerDegree)
      const key = y * 100000 + x
      let months = grid.get(key)
      if (!months) {
        months = Array(12).fill(0)
        grid.set(key, months)
      }
      months[month] = months[month]! + 1
      const tile = `${Math.floor(lat * tilesPerDegree)}_${Math.floor(lng * tilesPerDegree)}`
      if (!tiles.has(tile)) tiles.set(tile, [])
      tiles.get(tile)!.push([lat, lng, date, title, source])
      records++
    },
    finish() {
      if (!records) throw new Error(`Empty layer ${id}`)
      mkdirSync(`${temp}/${id}`)
      for (const [tile, rows] of tiles) write(`${id}/${tile}`, rows)
      write(
        `${id}/overview`,
        Array.from(grid, ([key, months]) => {
          const y = Math.round(key / 100000)
          return [y, key - y * 100000, ...months]
        }),
      )
      inventory[id] = { snapshot, note, tiles: [...tiles.keys()].sort(), records }
      console.log(id, records, tiles.size)
      tiles.clear()
      grid.clear()
    },
  }
}
const requests = snapshot("service_request")
const services = new Map(
  ["noise", "illegal_parking", "street_conditions", "sanitation"].map((id) => [
    id,
    layer(id as MapLayer, requests, "NYC 311 requests. Several reports can refer to one incident."),
  ]),
)
for (const row of db.prepare("SELECT payload FROM service_request_cells").iterate()) {
  for (const [lat, lng, items] of JSON.parse(String(row.payload)) as [
    number,
    number,
    ServiceRequest[],
  ][])
    for (const item of items)
      services
        .get(item.topic)!
        .add(
          lat,
          lng,
          item.createdAt,
          `${item.complaintType} · ${item.status}`,
          `${item.agency} 311 · ${item.sourceId}`,
        )
}
for (const data of services.values()) data.finish()
const rodents = layer(
  "rodents",
  snapshot("inspection"),
  "NYC Health inspections, including follow-ups. An inspection alone does not confirm rat activity.",
)
for (const row of db.prepare("SELECT payload FROM inspection_cells").iterate()) {
  for (const [lat, lng, items] of JSON.parse(String(row.payload)) as [number, number, string[][]][])
    for (const item of items)
      rodents.add(lat, lng, item[1]!, item[2] || "Inspection", `DOHMH · ${item[0]}`)
}
rodents.finish()
for (const row of db.prepare("SELECT * FROM neighborhood_releases").all()) {
  const id = String(row.layer) as NeighborhoodLayer
  const data = layer(
    id,
    String(row.snapshot),
    JSON.parse(String(row.manifest)).limitations.join(" "),
  )
  for (const cell of db
    .prepare("SELECT payload FROM neighborhood_cells WHERE snapshot=?")
    .iterate(row.snapshot!)) {
    for (const item of JSON.parse(String(cell.payload)) as NeighborhoodRecord[])
      data.add(
        item.latitude,
        item.longitude,
        item.date ?? "",
        `${item.title} · ${item.detail}`,
        `${item.source} · ${item.sourceId}`,
      )
  }
  data.finish()
}
const hpd = snapshot("hpd")
if (db.prepare("SELECT count(*) AS n FROM address_releases").get()?.n !== 1)
  throw new Error("Expected one address release")
const locations = new Map<string, [number, number]>()
for (const row of db
  .prepare("SELECT payload FROM address_points ORDER BY version,lookup,point_id")
  .iterate()) {
  const { bin, location, alias } = JSON.parse(String(row.payload))
  if (bin && !alias && !locations.has(bin))
    locations.set(bin, [location.latitude, location.longitude])
}
const note =
  "HPD · One approximate point per linked building. Buildings without a unique link and mapped address are omitted."
const complaints = layer("complaints", hpd, note + " Complaints are reports, not findings.")
const violations = layer("violations", hpd, note + " Status reflects the source snapshot.")
const seen = new Set<string>()
// Keep the unique building links on the outside of the indexed history lookup.
for (const row of db
  .prepare(`SELECT h.payload, links.bin FROM
  (SELECT bin, min(building) building FROM hpd_buildings WHERE snapshot=? GROUP BY bin HAVING count(*)=1) links
  CROSS JOIN hpd_history h ON h.snapshot=? AND h.building=links.building`)
  .iterate(hpd, hpd)) {
  const at = locations.get(String(row.bin))
  if (!at) continue
  for (const item of JSON.parse(String(row.payload)) as HpdEvent[]) {
    if (item.bin !== row.bin || item.date < "2025-12-01" || item.date >= "2026-12-01") continue
    if (item.kind === "violation")
      violations.add(
        ...at,
        item.date,
        `Class ${item.violationClass} · ${item.violationStatus}`,
        `HPD ${item.sourceId} · BIN ${item.bin}`,
      )
    else if (!seen.has(item.complaintId)) {
      seen.add(item.complaintId)
      complaints.add(
        ...at,
        item.date,
        "Housing complaint",
        `HPD ${item.complaintId} · BIN ${item.bin}`,
      )
    }
  }
}
complaints.finish()
violations.finish()
db.close()
// Bus stops and route geometries are built from MTA releases by build:transport.
if (
  Object.keys(mapLayers).some(
    (id) =>
      !Object.hasOwn(mobilityLayers, id) &&
      !Object.hasOwn(serviceLayers, id) &&
      !["bus", "busRoutes", "subwayRoutes"].includes(id) &&
      !Object.hasOwn(inventory, id),
  )
)
  throw new Error("Incomplete NYC layer inventory")
writeFileSync(`${temp}/index.json`, JSON.stringify(inventory))
mkdirSync("apps/api/dist/public/nyc", { recursive: true })
if (existsSync(out)) rmSync(out, { recursive: true })
renameSync(temp, out)
