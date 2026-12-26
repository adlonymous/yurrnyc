import {
  mapLayers,
  tilesPerDegree,
  type LayerInventory,
  type LayerPoint,
  type MapLayer,
} from "../src/map-layers"
import type { InvestigationMap, Position } from "./investigation-map"
import {
  loadRouteNetwork,
  routeOverlay,
  registerStop,
  stopServices,
  subwayColor,
  type RouteLayer,
} from "./route-overlay"
import { mobilityFile } from "./mobility"
import { appendParkingSign } from "./curb-details"
import { busDisplayName } from "./departures"
import { distanceMeters } from "@yurrnyc/geospatial/distance"
import { createElement, ChevronRight } from "lucide"

type Transport = "parking" | "bus" | "transit" | RouteLayer
type Row = [...LayerPoint, angle?: number]
const root = "/nyc/transport"
const files = new Map<string, Promise<Row[]>>()
let catalog: Promise<Pick<LayerInventory, Transport>> | undefined
/** The map and nearby lists use the same dated MTA stop inventory. */
export function transportCatalog(): Promise<Pick<LayerInventory, Transport>> {
  return (catalog ??= fetch(`${root}/index.json`)
    .then((r) => {
      if (!r.ok) throw new Error("Transport catalog unavailable")
      return r.json()
    })
    .catch((error) => {
      catalog = undefined
      throw error
    }))
}
function rows(name: string): Promise<Row[]> {
  const cached = files.get(name)
  if (cached) return cached
  const data = fetch(`${root}/${name}.bin`)
    .then((r) => {
      if (!r.ok || !r.body) throw new Error("Transport tile unavailable")
      return new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json()
    })
    .catch((error) => {
      files.delete(name)
      throw error
    })
  if (files.size >= 24) files.delete(files.keys().next().value!)
  files.set(name, data)
  return data
}
/** Boardable bus stops with routes grouped under each stop ID. */
export const busStops = () => rows("bus")
/** Six metres either side of the posted sign, for legibility only. */
export function signLine(at: Position, angle: number): [Position, Position] {
  const end = (m: number) => ({
    latitude: at.latitude + (m * Math.sin(angle)) / 111100,
    longitude: at.longitude + (m * Math.cos(angle)) / 84500,
  })
  return [end(-6), end(6)]
}
/** Preserve list access even for signs without a nearby road. */
export async function parkingLine(at: Position, sourceId: string) {
  const tile = `${Math.floor(at.latitude * tilesPerDegree)}_${Math.floor(at.longitude * tilesPerDegree)}`
  const angle = (await rows(tile)).find((row) => row[4] === `nfid-uabd · ${sourceId}`)?.[5]
  return angle === undefined ? undefined : signLine(at, angle)
}
/** Transportation overlays never take a density axis or replace market shading. */
export function isTransport(id: MapLayer): id is Transport {
  return (
    id === "parking" ||
    id === "transit" ||
    id === "bus" ||
    id === "busRoutes" ||
    id === "subwayRoutes"
  )
}
function subwayBadge(route: string) {
  const badge = document.createElement("span")
  badge.textContent = route
  badge.style.backgroundColor = subwayColor(route)
  if (["N", "Q", "R", "W", "L", "G"].includes(route)) badge.style.color = "#111"
  return badge
}

function subwayLinePopup(
  map: InvestigationMap,
  at: Position,
  services: string[],
  names: Record<string, string>,
  note: string,
  stations: Row[],
) {
  const box = document.createElement("div")
  box.className = "transport-popup subway-line"
  const head = document.createElement("div")
  head.className = "station-head"
  const lines = new Map<string, string[]>()
  for (const service of services) {
    const code = service === "5 Peak" ? "5" : service
    const title = names[service]! + (service === "5 Peak" ? " (peak)" : "")
    const codes = lines.get(title) ?? []
    codes.push(["ST", "SF", "SR"].includes(code) ? "S" : code)
    lines.set(title, codes)
  }
  for (const [title, codes] of lines) {
    const row = document.createElement("div")
    row.className = "station-routes"
    row.append(...codes.map(subwayBadge), title)
    head.append(row)
  }
  box.append(head)
  const selected = new Set(services.map((s) => (s === "5 Peak" ? "5" : s)))
  const closest = stations
    .flatMap((row) => {
      const [latitude, longitude, , label, source] = row
      const routes = stopServices("transit", source.split(" · ")[1]!, label).filter((s) =>
        selected.has(s),
      )
      if (!routes.length) return []
      const destination = { latitude, longitude }
      return [{ row, destination, routes, meters: distanceMeters({ origin: at, destination }) }]
    })
    .sort((a, b) => a.meters - b.meters)
    .slice(0, 2)
  if (closest.length) {
    const heading = document.createElement("div")
    heading.className = "line-stations-title"
    heading.textContent = "Nearest stations · Straight-line distance"
    box.append(heading)
  }
  for (const { row, destination, routes, meters } of closest) {
    const button = document.createElement("button")
    const name = row[3].split(" · ")[0]!
    const distance = document.createElement("span")
    distance.textContent =
      meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`
    button.setAttribute(
      "aria-label",
      `${name}, ${routes.join(", ")}, ${distance.textContent}. View scheduled departures`,
    )
    button.append(name, distance, createElement(ChevronRight))
    button.onclick = () => map.locate(destination, transitStopPopup("transit", [row]))
    box.append(button)
  }
  const foot = document.createElement("div")
  foot.className = "station-foot"
  const link = document.createElement("a")
  link.href = "https://data.ny.gov/d/s692-irgq"
  link.target = "_blank"
  link.rel = "noreferrer"
  link.title = note
  const date = note.match(/· (\w+ \d{4})\./)?.[1]
  link.textContent = date ? `MTA · ${date} ↗` : "MTA ↗"
  foot.append("Service may vary", link)
  box.append(foot)
  return box
}

/** Map markers and nearby results share the same stop IDs and timetable presentation. */
export function transitStopPopup(mode: "bus" | "transit", items: Row[]) {
  const bus = mode === "bus"
  const box = document.createElement("div")
  box.className = `city-popup transport-popup station-popup ${bus ? "bus-popup" : "subway-popup"}`
  const head = document.createElement("div")
  head.className = "station-head"
  const names = new Set<string>(),
    routes = new Set<string>()
  const links = new Map<string, HTMLAnchorElement>()
  const station = items[0]![4].startsWith("39hk-")
  const kind = document.createElement("span")
  kind.className = "station-kind"
  kind.textContent = bus ? "Bus stop" : station ? "Subway station" : "Subway entrance"
  box.append(head, kind)
  for (const [, , , label, source] of items) {
    const [dataset, key] = source.split(" · ")
    const id = key!.split(":")[0]!
    const parts = label.split(" · ")
    names.add(bus ? busDisplayName(parts[0]!).replaceAll("/", " / ") : parts[0]!)
    for (const route of parts.at(-1)!.split(bus ? ", " : " ")) routes.add(route)
    registerStop(box, mode, key!, label)
    const link = document.createElement("a")
    link.href = `https://data.ny.gov/d/${dataset}`
    link.target = "_blank"
    link.rel = "noreferrer"
    link.textContent = `MTA ${bus ? "stop" : "station"} ${id} ↗`
    link.title = source
    links.set(id, link)
  }
  const title = document.createElement("div")
  title.textContent = [...names].join(" / ")
  const badges = document.createElement("div")
  badges.className = "station-routes"
  for (const route of routes) {
    const badge = bus ? document.createElement("span") : subwayBadge(route)
    if (bus) badge.textContent = route
    badges.append(badge)
  }
  if (bus) {
    head.append(title)
    box.insertBefore(badges, kind)
  } else head.append(badges, title)
  if (!bus && !station) {
    kind.className = "entrance-kind"
    kind.textContent = `Subway entrance · ${items[0]![3].split(" · ")[1]}`
  }
  const foot = document.createElement("div")
  foot.className = "station-foot"
  foot.append("Scheduled · New York time", ...links.values())
  box.append(foot)
  return box
}
function details(id: "bus" | "transit" | "parking", items: Row[]) {
  if (id === "transit" || id === "bus") return transitStopPopup(id, items)
  const box = document.createElement("div")
  for (const [, , , label, source] of items) appendParkingSign(box, label, source)
  return box
}
/** Load parking detail only at street zoom. Ignore stale viewport responses. */
export function setupTransport(
  map: InvestigationMap,
  selected: Set<MapLayer>,
  focusedBusRoutes: ReadonlySet<string>,
) {
  const group = map.group("city")
  const status = document.getElementById("transport-status")!
  const active = new Map<RouteLayer, symbol>()
  let stationRows: Row[] = []
  function updateRoutes() {
    for (const id of ["busRoutes", "subwayRoutes"] as const) {
      if (!selected.has(id)) {
        if (active.delete(id)) map.routes(id)
        continue
      }
      if (active.has(id)) continue
      const token = Symbol()
      active.set(id, token)
      void Promise.all([loadRouteNetwork(id), transportCatalog()])
        .then(([network, catalog]) => {
          if (active.get(id) !== token) return
          const note = catalog[id].note
          map.routes(
            id,
            routeOverlay(
              id,
              network,
              note,
              id === "subwayRoutes"
                ? (at, services) =>
                    subwayLinePopup(map, at, services, network.names, note, stationRows)
                : undefined,
            ),
          )
        })
        .catch(() => {
          if (active.get(id) !== token) return
          active.delete(id)
          status.textContent = `${mapLayers[id][0]} unavailable`
        })
    }
  }
  let generation = 0,
    previous = ""
  async function update() {
    updateRoutes()
    const transport = [...selected].filter(isTransport)
    const ids = transport.filter((id) => id !== "busRoutes" && id !== "subwayRoutes")
    // Nearby stops can open a route even with the citywide Bus overlay off.
    if (focusedBusRoutes.size && !ids.includes("bus")) ids.push("bus")
    const { north, south, east, west, zoom } = map.view()
    const key = ids.length
      ? [...transport, ...focusedBusRoutes, north, south, east, west, zoom].join(":")
      : transport.join(":")
    if (previous === key) return
    previous = key
    const current = ++generation
    group.clear()
    status.textContent = ""
    if (!ids.length) return
    if (ids.includes("parking") && zoom < 15)
      status.textContent = "Zoom in to see parking signs and metered curbs"
    await Promise.all(
      ids.map(async (id) => {
        if (id === "parking" && zoom < 15) return
        try {
          const manifest = (await transportCatalog())[id]
          if (current !== generation) return
          const tiles =
            id === "parking"
              ? manifest.tiles.filter((tile) => {
                  const [y, x] = tile.split("_").map(Number)
                  return (
                    y! >= Math.floor(south * tilesPerDegree) &&
                    y! <= north * tilesPerDegree &&
                    x! >= Math.floor(west * tilesPerDegree) &&
                    x! <= east * tilesPerDegree
                  )
                })
              : [id]
          const data = await Promise.all(tiles.map(rows))
          if (id === "transit") {
            try {
              const stations = await mobilityFile<Row[]>("stations.bin")
              stationRows = stations
              if (zoom < 15) data.length = 0
              data.push(stations)
            } catch {
              if (current === generation) status.textContent = "Subway station points unavailable"
            }
          }
          if (current !== generation) return
          const sites = new Map<string, Row[]>()
          for (const tile of data)
            for (const row of tile) {
              const [lat, lng] = row
              if (lat < south || lat > north || lng < west || lng > east) continue
              const key = `${lat},${lng}`
              const items = sites.get(key) ?? []
              items.push(row)
              sites.set(key, items)
            }
          const stationRadius = Math.max(6, Math.min(9, Math.round(zoom) - 7))
          const logos: { x: number; y: number; items: Row[] }[] = []
          for (const items of sites.values()) {
            const [latitude, longitude, , , , angle] = items[0]!
            const at = { latitude, longitude }
            const station = items.some((row) => row[4].startsWith("39hk-"))
            const connected =
              id === "bus" &&
              focusedBusRoutes.size > 0 &&
              items.some((row) =>
                stopServices("bus", row[4], row[3]).some((service) =>
                  focusedBusRoutes.has(service),
                ),
              )
            if (id === "bus" && focusedBusRoutes.size && !connected) continue
            if (station) {
              // Keep the first station's real position and include nearby platforms in its popup.
              const { x, y } = map.screenPoint(at)
              const overlap = logos.find(
                (logo) => Math.hypot(logo.x - x, logo.y - y) < stationRadius * 2 + 3,
              )
              if (overlap) {
                overlap.items.push(...items)
                continue
              }
              logos.push({ x, y, items })
            }
            group.add({
              at,
              station,
              color: station ? "#0039a6" : mapLayers[id][1],
              radius: station ? stationRadius : (id === "bus" ? 3 : 5) + (zoom >= 16 ? 1 : 0),
              weight: station ? 0 : id === "parking" ? 3 : 1.5,
              ...(connected
                ? { color: "#fff", stroke: mapLayers.bus[1], radius: 5, weight: 2.5 }
                : {}),
              ...(angle === undefined ? {} : { line: signLine(at, angle) }),
              popup: () => details(id, items),
            })
          }
        } catch {
          if (current === generation) {
            previous = ""
            status.textContent = `${mapLayers[id][0]} unavailable`
          }
        }
      }),
    )
  }
  map.onMove(update)
  return update
}
