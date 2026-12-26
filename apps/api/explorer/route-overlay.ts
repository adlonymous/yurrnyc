import { mapLayers } from "../src/map-layers"
import { showDepartures } from "./departures"
import type { RouteCoordinate, RouteNetwork } from "../src/transit-routes"
import type { Position } from "./investigation-map"

/** Route geometry stays separate from the independently controlled boarding points. */
export type RouteLayer = "busRoutes" | "subwayRoutes"
/** Both map engines use the same line widths, colors and tap lookup. */
export type RouteOverlay = {
  strokes: { color: string; lines: RouteCoordinate[][]; width: number }[]
  inspect: (at: Position, pixels: number) => HTMLElement | undefined
}
/** Match the line families used by the station badges. */
export function subwayColor(route: string) {
  const code = route.split(" ")[0]!
  for (const [lines, color] of [
    ["123", "#c82431"],
    ["456", "#008447"],
    ["7", "#95349a"],
    ["ACE", "#004d99"],
    ["BDFM", "#ff751e"],
    ["NQRW", "#ffcf16"],
    ["G", "#99ce53"],
    ["JZ", "#835128"],
    ["L", "#a8aaad"],
  ] as const)
    if (code.length === 1 && lines.includes(code)) return color
  return "#565656"
}

const networks = new Map<RouteLayer, Promise<RouteNetwork>>()

/** The MTA entrance inventory calls three independent shuttles S. Resolve by station ID. */
export function stopServices(mode: "transit" | "bus", sourceId: string, detail: string) {
  const routes = detail.split(" · ").at(-1)!
  if (mode === "bus") return routes.split(", ").map((route) => route.replace(/ \(shuttle\)$/, ""))
  const station = sourceId.split(":")[0]!
  return routes.split(" ").flatMap((route) => {
    if (route !== "S") return [route]
    if (["163", "317", "468", "11", "469", "402", "465"].includes(station)) return ["ST"]
    if (["139", "178", "141", "142", "42", "342"].includes(station)) return ["SF"]
    if (["199", "200", "201", "202", "203"].includes(station)) return ["SR"]
    return []
  })
}

/** Keep service IDs with the popup so list, marker and grouped entrance taps agree. */
export function registerStop(
  popup: HTMLElement,
  mode: "transit" | "bus",
  sourceId: string,
  detail: string,
) {
  // The lazy MapLibre bundle has a separate module instance. Carry IDs on the shared node.
  popup.dataset.routeLayer = mode === "bus" ? "busRoutes" : "subwayRoutes"
  const services = new Set(popup.dataset.services?.split(",") ?? [])
  for (const route of stopServices(mode, sourceId, detail)) services.add(route)
  popup.dataset.services = [...services].join(",")
  const stops = new Set(popup.dataset.stops?.split(",") ?? [])
  stops.add(`${mode}:${sourceId.split(":")[0]}`)
  popup.dataset.stops = [...stops].join(",")
  if (!popup.querySelector(".departures")) {
    const panel = document.createElement("section")
    panel.className = "departures"
    panel.setAttribute("aria-live", "polite")
    popup.append(panel)
  }
}

/** Popup focus is temporary and never changes the shared layer selection. */
export function setupRouteFocus(
  paint: (
    strokes: RouteOverlay["strokes"],
    layer?: RouteLayer,
    services?: string[],
    focusedBus?: RouteOverlay,
  ) => void,
) {
  let current: HTMLElement | undefined
  let generation = 0
  let timer: number | undefined
  return (popup?: HTMLElement) => {
    window.clearInterval(timer)
    const revision = ++generation
    if (current) {
      current.querySelector(".route-focus")?.remove()
      paint([])
    }
    current = undefined
    if (!popup) return
    const layer = popup.dataset.routeLayer
    if (layer !== "busRoutes" && layer !== "subwayRoutes") return
    const selected = new Set(popup.dataset.services?.split(",") ?? [])
    current = popup
    void showDepartures(popup)
    timer = window.setInterval(() => void showDepartures(popup), 60000)
    const note = document.createElement("small")
    note.className = "route-focus"
    note.setAttribute("role", "status")
    note.textContent = "Loading routes…"
    popup.append(note)
    void loadRouteNetwork(layer)
      .then((network) => {
        if (revision !== generation) return
        const services = [...selected].filter((s) => Object.hasOwn(network.names, s))
        if (!services.length) {
          note.textContent = "Route geometry unavailable."
          return
        }
        const paths = network.paths
          .filter((p) => p.services.some((s) => selected.has(s)))
          .map((p) => ({ ...p, services: p.services.filter((s) => selected.has(s)) }))
        const focused = routeOverlay(layer, { names: network.names, paths }, "")
        paint(
          focused.strokes.map((stroke) => ({ ...stroke, width: layer === "busRoutes" ? 5 : 6 })),
          layer,
          services,
          layer === "busRoutes" ? focused : undefined,
        )
        note.textContent = `Highlighted: ${services.join(" · ")}`
        note.classList.add("routes-ready")
      })
      .catch(() => {
        if (revision === generation) note.textContent = "Route geometry unavailable."
      })
  }
}
/** Fetch only selected networks and share them across camera changes. */
export function loadRouteNetwork(id: RouteLayer) {
  const previous = networks.get(id)
  if (previous) return previous
  const pending = fetch(`/nyc/transport/${id}.bin`)
    .then(async (r) => {
      if (!r.ok || !r.body) throw new Error("MTA route geometry unavailable")
      return (await new Response(
        r.body.pipeThrough(new DecompressionStream("gzip")),
      ).json()) as RouteNetwork
    })
    .catch((error) => {
      networks.delete(id)
      throw error
    })
  networks.set(id, pending)
  return pending
}

/** Test each actual segment, so taps near parallel tracks can disclose multiple services. */
function nearLine(points: RouteCoordinate[], at: Position, pixels: number) {
  const scale = pixels / 360,
    vertical = scale / Math.cos((at.latitude * Math.PI) / 180)
  let x = 0,
    y = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!,
      u = (p[0] - at.longitude) * scale,
      v = (p[1] - at.latitude) * vertical
    if (
      i &&
      Math.min(x, u) <= 5 &&
      Math.max(x, u) >= -5 &&
      Math.min(y, v) <= 5 &&
      Math.max(y, v) >= -5
    ) {
      const dx = u - x,
        dy = v - y
      const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy)))
      if (Math.hypot(x + dx * t, y + dy * t) <= 5) return true
    }
    x = u
    y = v
  }
  return false
}
/** Group paths by paint to keep the route network small in both renderers. */
export function routeOverlay(
  id: RouteLayer,
  network: RouteNetwork,
  note: string,
  subwayPopup?: (at: Position, services: string[]) => HTMLElement,
): RouteOverlay {
  const bus = id === "busRoutes"
  const groups = new Map<string, RouteCoordinate[][]>()
  for (const { services, points } of network.paths) {
    const color = bus ? mapLayers.busRoutes[1] : subwayColor(services[0]!)
    const lines = groups.get(color) ?? []
    lines.push(points)
    groups.set(color, lines)
  }
  return {
    strokes: Array.from(groups, ([color, lines]) => ({ color, lines, width: bus ? 2.5 : 4 })),
    inspect(at, pixels) {
      const matches = new Set<string>()
      for (const path of network.paths)
        if (nearLine(path.points, at, pixels))
          for (const service of path.services) matches.add(service)
      if (!matches.size) return
      const services = [...matches].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      if (!bus && subwayPopup) return subwayPopup(at, services)
      const box = document.createElement("div")
      box.className = "city-popup transport-popup"
      const title = document.createElement("b")
      title.textContent = mapLayers[id][0]
      box.append(title)
      for (const service of services) {
        const row = document.createElement("p")
        row.textContent = `${service} · ${network.names[service]}`
        box.append(row)
      }
      const link = document.createElement("a")
      link.href = `https://data.ny.gov/d/${bus ? "bzwk-3hb4" : "s692-irgq"}`
      link.target = "_blank"
      link.rel = "noreferrer"
      link.textContent = note
      box.append(link)
      return box
    },
  }
}

/** A single tap can hit both an elevated subway and a street bus route. */
export function inspectRoutes(
  routes: Map<RouteLayer, RouteOverlay>,
  at: Position,
  pixels: number,
  focusedBus?: RouteOverlay,
) {
  const box = document.createElement("div")
  const visible = focusedBus ? new Map(routes).set("busRoutes", focusedBus) : routes
  for (const layer of visible.values()) {
    const info = layer.inspect(at, pixels)
    if (info?.classList.contains("subway-line")) {
      box.className = "station-popup city-popup route-inspection"
      box.prepend(info)
    } else if (info) box.append(info)
  }
  return box.childElementCount ? box : undefined
}
