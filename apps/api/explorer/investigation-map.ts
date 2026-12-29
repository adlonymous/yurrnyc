import * as L from "leaflet"
import { inspectRoutes, setupRouteFocus, type RouteLayer, type RouteOverlay } from "./route-overlay"
import { drawBasemap } from "./basemap"
import { setupMapZoom } from "./map-zoom"
import type { CitySurface } from "./city-heatmap"
import type { FootprintLayer } from "./hpd-footprint-layer"

/** Positions from investigation APIs use named coordinates; renderers own axis ordering. */
export type Position = { latitude: number; longitude: number }
export type MapView = Position & { zoom: number }
export const homeView: MapView = { latitude: 40.734, longitude: -73.977, zoom: 13 }
export type MapEvidence = {
  parcel?: "selected" | "pinned" | "ordinary"
  lots?: [number, number][][][]
  stroke?: string
  station?: boolean
  line?: Position[]
  at: Position
  popup: HTMLElement | (() => HTMLElement)
  color: string
  radius: number
  weight: number
  count?: number
}
export type BuildingChoices = (bin: string, content: HTMLElement) => void
export type InvestigationMap = {
  onBusFocus(listener: (services: string[]) => void): void
  routes(id: RouteLayer, overlay?: RouteOverlay): void
  footprints(layer?: FootprintLayer): void
  heatmap(surface?: CitySurface, inspect?: (at: Position) => HTMLElement | undefined): void
  view(): MapView & { north: number; south: number; east: number; west: number }
  move(view: MapView): void
  onMove(listener: () => void): void
  reset(): void
  investigate(at: Position, address: string, bin: string): void
  showRadius(meters: number | null): void
  worldPixels(): number
  screenPoint(at: Position): { x: number; y: number }
  recenter(): void
  locate(at: Position, popup: HTMLElement): void
  closeInspectionHistory(): void
  closeLotPopup(): void
  group(name: string): {
    clear(): void
    add(point: MapEvidence): void
    syncLots?(lots: Map<string, MapEvidence>): void
  }
}
export const sourceButton = '<button id="credits">NYC Open Data · Sources & changes</button>'
export const osmCredit =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>'

/** Keep Leaflet available for browsers without WebGL and for renderer comparisons. */
export function leafletMap(choices: BuildingChoices): InvestigationMap {
  const map = L.map("map", {
    minZoom: 13,
    maxZoom: 19,
    zoomSnap: 0,
    bounceAtZoomLimits: false,
    scrollWheelZoom: false,
    zoomAnimation: false,
    zoomControl: false,
    maxBounds: [
      [40.44, -74.3],
      [40.96, -73.66],
    ],
  }).setView([homeView.latitude, homeView.longitude], homeView.zoom)
  map.attributionControl.setPrefix(
    '<a href="/leaflet-license.txt" target="_blank" rel="noreferrer">Leaflet</a> · ' + sourceButton,
  )
  L.control.zoom({ position: "topright" }).addTo(map)
  setupMapZoom(map)
  L.control.scale({ imperial: false }).addTo(map)
  new ResizeObserver(() => map.invalidateSize()).observe(map.getContainer())
  const notice = document.getElementById("notice")!
  let surface: CitySurface | undefined
  const routes = new Map<RouteLayer, RouteOverlay>()
  const paths = new Map<RouteLayer, L.LayerGroup>()
  map.createPane("inspection-lots").style.zIndex = "340"
  const lotRenderer = L.canvas({ pane: "inspection-lots" })
  for (const id of ["busRoutes", "subwayRoutes"] as const) {
    const pane = map.createPane(id)
    pane.style.zIndex = id === "busRoutes" ? "350" : "360"
    pane.style.pointerEvents = "none"
    paths.set(id, L.layerGroup().addTo(map))
  }
  let housing: FootprintLayer | undefined
  // Keep stops selectable where DOT lane geometry crosses their coordinates.
  map.createPane("mobility-lines").style.zIndex = "365"
  const focusPane = map.createPane("route-focus")
  focusPane.style.zIndex = "370"
  focusPane.style.pointerEvents = "none"
  const focusPaths = L.layerGroup().addTo(map)
  let busFocus: ((services: string[]) => void) | undefined
  let focusedBus: RouteOverlay | undefined
  const focusRoutes = setupRouteFocus((strokes, layer, services, overlay) => {
    const bus = layer === "busRoutes" && strokes.length > 0
    focusedBus = bus ? overlay : undefined
    map.getPane("busRoutes")!.style.visibility = bus ? "hidden" : "visible"
    map.getContainer().classList.toggle("bus-stop-focus", bus)
    busFocus?.(bus ? (services ?? []) : [])
    focusPaths.clearLayers()
    for (const id of paths.keys())
      map.getPane(id)!.style.opacity = !bus && strokes.length ? "0.22" : "1"
    if (!strokes.length) return
    const renderer = L.canvas({ pane: "route-focus", padding: 0.35 }).addTo(focusPaths)
    const lines = strokes.map(({ lines }) =>
      lines.map((line) => line.map(([lng, lat]) => L.latLng(lat, lng))),
    )
    for (const outline of [true, false])
      strokes.forEach(({ color, width }, i) => {
        L.polyline(lines[i]!, {
          renderer,
          pane: "route-focus",
          color: outline ? "#fff" : color,
          weight: width + (outline ? 3 : 0),
          interactive: false,
        }).addTo(focusPaths)
      })
  })
  map.on("popupopen", (e) => {
    const content = e.popup.getContent()
    if (content instanceof HTMLElement) focusRoutes(content)
  })
  map.on("popupclose", () => focusRoutes())
  let inspect: ((at: Position) => HTMLElement | undefined) | undefined
  void drawBasemap(
    map,
    notice,
    () => surface,
    () => housing,
    (bin, at) => {
      if (routes.size || focusedBus) {
        const info = inspectRoutes(
          routes,
          { latitude: at.lat, longitude: at.lng },
          map.options.crs!.scale(map.getZoom()),
          focusedBus,
        )
        if (info) {
          map.openPopup(info, at)
          return
        }
      }
      const info = inspect?.({ latitude: at.lat, longitude: at.lng })
      if (!info && !bin) return
      const content = document.createElement("div")
      content.className = "building-choices"
      const body = document.createElement("div")
      if (bin && housing) body.append(housing.inspect(bin))
      if (info) body.append(info)
      if (bin) {
        body.append(content)
        choices(bin, content)
      }
      map.openPopup(body, at, { minWidth: Math.min(245, map.getSize().x - 66) })
    },
  ).catch(() => {
    notice.hidden = false
  })
  const overlays = L.layerGroup().addTo(map)
  let bounds: L.LatLngBounds | undefined
  let center: L.LatLng | undefined
  let scope: number | null = null
  const boundary = L.layerGroup().addTo(map)
  const credited = new Set<string>()
  function clearCredit(name?: string) {
    const hadCredit = credited.size > 0
    if (name) credited.delete(name)
    else credited.clear()
    if (hadCredit && !credited.size) map.attributionControl.removeAttribution(osmCredit)
  }
  return {
    onBusFocus(listener) {
      busFocus = listener
    },
    routes(id, overlay) {
      const group = paths.get(id)!
      group.clearLayers()
      if (routes.delete(id)) map.closePopup()
      if (!overlay) return
      routes.set(id, overlay)
      const renderer = L.canvas({ pane: id, padding: 0.35 }).addTo(group)
      for (const { lines, color, width } of overlay.strokes) {
        L.polyline(
          lines.map((line) => line.map(([lng, lat]) => L.latLng(lat, lng))),
          { renderer, pane: id, color, weight: width, opacity: 0.88, interactive: false },
        ).addTo(group)
      }
    },
    footprints(layer) {
      if (housing) map.closePopup()
      housing = layer
      map.fire("footprintchange")
    },
    heatmap(next, listener) {
      if (surface) map.closePopup()
      inspect = listener
      if (surface === next) return
      surface = next
      map.fire("heatmapchange")
    },
    view() {
      const { lat, lng } = map.getCenter(),
        b = map.getBounds()
      return {
        latitude: lat,
        longitude: lng,
        zoom: map.getZoom(),
        north: b.getNorth(),
        south: b.getSouth(),
        west: b.getWest(),
        east: b.getEast(),
      }
    },
    move({ latitude, longitude, zoom }) {
      map.invalidateSize({ pan: false })
      map.setView([latitude, longitude], zoom, { animate: false })
    },
    onMove(listener) {
      map.on("moveend resize", listener)
    },
    reset() {
      boundary.clearLayers()
      center = undefined
      scope = null
      map.fire("buildingchange", { bin: "" })
      map.closePopup()
      overlays.clearLayers()
      clearCredit()
      bounds = undefined
    },
    investigate(at, address, bin) {
      map.invalidateSize({ pan: false })
      map.fire("buildingchange", { bin })
      center = L.latLng(at.latitude, at.longitude)
      bounds = center.toBounds(500)
      this.recenter()
      const tooltip = document.createElement("span")
      tooltip.textContent = address
      L.marker(center, {
        title: address,
        icon: L.divIcon({ className: "pin", iconSize: [34, 34], iconAnchor: [17, 36] }),
      })
        .addTo(overlays)
        .bindTooltip(tooltip)
    },
    screenPoint(at) {
      return map.latLngToContainerPoint([at.latitude, at.longitude])
    },
    worldPixels() {
      return 256 * 2 ** map.getZoom()
    },
    showRadius(radius) {
      if (!center || scope === radius) return
      scope = radius
      boundary.clearLayers()
      if (!radius) {
        bounds = center.toBounds(500)
        this.recenter()
        return
      }
      bounds = L.circle(center, {
        radius,
        color: "#111",
        weight: 2,
        dashArray: "8 5",
        fillOpacity: 0.025,
        interactive: false,
      })
        .addTo(boundary)
        .getBounds()
      this.recenter()
      L.marker([bounds.getNorth(), center.lng], {
        icon: L.divIcon({
          className: "radius-label",
          html: `${radius} m`,
          iconSize: [56, 23],
          iconAnchor: [28, 12],
        }),
        interactive: false,
        keyboard: false,
        zIndexOffset: -1000,
      }).addTo(boundary)
    },
    recenter() {
      map.closePopup()
      if (bounds) map.fitBounds(bounds, { padding: [22, 22], maxZoom: 18, animate: false })
    },
    closeLotPopup() {
      if (map.getContainer().querySelector(".lot-popup")) map.closePopup()
    },
    closeInspectionHistory() {
      if (map.getContainer().querySelector(".inspection-history")) map.closePopup()
    },
    locate(at, popup) {
      const position = L.latLng(at.latitude, at.longitude)
      map.setView(position, 18, { animate: false })
      L.popup().setLatLng(position).setContent(popup).openOn(map)
    },
    group(name) {
      const group = L.layerGroup()
      const city = name === "city" || name.startsWith("city:")
      const parent = city ? map : overlays
      group.addTo(parent)
      const polygons = new Map<string, L.Polygon>()
      function addLot({ lots, color, weight, popup }: MapEvidence) {
        return L.polygon(
          lots!.map((poly) => poly.map((ring) => ring.map(([x, y]) => L.latLng(y, x)))),
          {
            pane: "inspection-lots",
            renderer: lotRenderer,
            color,
            weight,
            fillOpacity: 0.52,
            bubblingMouseEvents: false,
            smoothFactor: 0,
          },
        )
          .addTo(group)
          .on("click", (e: L.LeafletMouseEvent) =>
            map.openPopup(typeof popup === "function" ? popup() : popup, e.latlng),
          )
      }
      return {
        syncLots(lots) {
          for (const [id, polygon] of polygons) {
            if (lots.has(id)) continue
            group.removeLayer(polygon)
            polygons.delete(id)
          }
          for (const [id, lot] of lots) {
            const polygon = polygons.get(id)
            if (!polygon) polygons.set(id, addLot(lot))
            else if (polygon.options.color !== lot.color) polygon.setStyle({ color: lot.color })
          }
        },
        clear() {
          polygons.clear()
          group.clearLayers()
          clearCredit(name)
        },
        add({ at, color, radius, weight, popup, count, line, station, stroke, lots }) {
          if (lots) {
            addLot({ at, lots, color, radius, weight, popup })
            return
          }
          if (station) {
            const marker = L.marker([at.latitude, at.longitude], {
              alt: "MTA subway station",
              icon: L.icon({
                iconUrl: "/mta-station.svg",
                iconSize: [radius * 2, radius * 2],
                iconAnchor: [radius, radius],
              }),
            }).addTo(group)
            marker.on("click", () =>
              map.openPopup(typeof popup === "function" ? popup() : popup, marker.getLatLng()),
            )
            return
          }
          if (line) {
            L.polyline(
              line.map((p) => L.latLng(p.latitude, p.longitude)),
              {
                color,
                weight,
                lineCap: "round",
                bubblingMouseEvents: false,
                ...(name === "city:mobility" ? { pane: "mobility-lines" } : {}),
              },
            )
              .bindPopup(popup, { autoPan: !city })
              .addTo(group)
            return
          }
          if (count) {
            const label = document.createElement("span")
            label.textContent = String(count)
            label.style.backgroundColor = color
            L.marker([at.latitude, at.longitude], {
              title: `${count} records`,
              icon: L.divIcon({
                className: "report-count",
                html: label,
                iconSize: [2 * radius, 2 * radius],
              }),
            })
              .bindPopup(popup)
              .addTo(group)
            return
          }
          const dot = L.circleMarker([at.latitude, at.longitude], {
            className: name === "nearby-bus" ? "nearby-bus" : "",
            bubblingMouseEvents: false,
            radius,
            weight,
            color: stroke ?? "white",
            fillColor: color,
            fillOpacity: 1,
          }).addTo(group)
          // City dots are recycled on move. Keep the selected stop open while following a route.
          if (city)
            dot.on("click", () =>
              map.openPopup(typeof popup === "function" ? popup() : popup, dot.getLatLng()),
            )
          else dot.bindPopup(popup)
          if (name === "amenities" || (name.startsWith("places-") && name !== "places-Subway")) {
            if (!credited.size) map.attributionControl.addAttribution(osmCredit)
            credited.add(name)
          }
        },
      }
    },
  }
}
