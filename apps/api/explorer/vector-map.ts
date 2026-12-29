import {
  Map as GLMap,
  Marker,
  Popup,
  NavigationControl,
  ScaleControl,
  addProtocol,
  type GeoJSONSource,
  type StyleSpecification,
  type ExpressionSpecification,
} from "maplibre-gl"
import { PMTiles, Protocol, type Source } from "pmtiles"
import { vectorPartSize } from "../src/vector-map"
import { setupNyc3dView } from "./nyc-3d-view"
import { buildingParcelIndex } from "./building-tints"
import { createTiltshiftBinLookup } from "./tiltshift-bins"
import type { BuildingChoices, InvestigationMap, MapEvidence, Position } from "./investigation-map"
import { homeView } from "./investigation-map"
import { inspectRoutes, setupRouteFocus, type RouteLayer, type RouteOverlay } from "./route-overlay"
import { heatmapRoads, type CitySurface } from "./city-heatmap"
import type { FootprintLayer } from "./hpd-footprint-layer"

// Tippecanoe produces a single logical archive. Staging stores it in immutable
// parts to fit its upload limits. A tile may straddle a part boundary.
function archiveSource(release: string): Source {
  return {
    getKey: () => release,
    async getBytes(offset, length, signal) {
      const bytes = new Uint8Array(length)
      let cursor = 0
      while (cursor < length) {
        const part = Math.floor((offset + cursor) / vectorPartSize)
        const start = (offset + cursor) % vectorPartSize
        const count = Math.min(length - cursor, vectorPartSize - start, 4 * 1024 * 1024)
        const response = await fetch(`/v1/map/${release}/${part}`, {
          signal: signal ?? null,
          headers: { Range: `bytes=${start}-${start + count - 1}` },
        })
        if (
          response.status !== 206 ||
          !response.headers.get("Content-Range")?.startsWith(`bytes ${start}-${start + count - 1}/`)
        )
          throw new Error("Invalid PMTiles range response")
        const chunk = await response.arrayBuffer()
        if (chunk.byteLength !== count) throw new Error("Truncated PMTiles range")
        bytes.set(new Uint8Array(chunk), cursor)
        cursor += count
      }
      return { data: bytes.buffer }
    },
  }
}
function streetWidth(edge: number): ExpressionSpecification {
  const width: ExpressionSpecification = ["min", 18, ["*", 0.21, ["get", "width"]]]
  return [
    "interpolate",
    ["exponential", 2],
    ["zoom"],
    12,
    1.3 + edge,
    15,
    ["+", width, edge],
    18,
    ["+", ["*", 8, width], edge],
  ]
}
function style(release: string): StyleSpecification {
  const empty = { type: "FeatureCollection" as const, features: [] }
  return {
    version: 8,
    sources: {
      overview: {
        type: "image",
        url: "/nyc/overview.png",
        // Projected bounds of the single texture in scripts/vector-overview.py.
        coordinates: [
          [-74.35546875, 40.97989806962013],
          [-73.564453125, 40.97989806962013],
          [-73.564453125, 40.380028402511826],
          [-74.35546875, 40.380028402511826],
        ],
      },
      nyc: { type: "vector", url: `pmtiles://${release}`, promoteId: { building: "bin" } },
      reports: { type: "geojson", data: empty, tolerance: 0 },
      busRoutes: { type: "geojson", data: empty },
      subwayRoutes: { type: "geojson", data: empty },
      routeFocus: { type: "geojson", data: empty },
      scope: { type: "geojson", data: empty },
    },
    layers: [
      { id: "water", type: "background", paint: { "background-color": "#a5d5ee" } },
      { id: "overview", type: "raster", source: "overview", paint: { "raster-fade-duration": 0 } },
      {
        id: "land",
        type: "fill",
        source: "nyc",
        "source-layer": "land",
        paint: { "fill-color": "#f1f0ea", "fill-antialias": false },
      },
      {
        id: "parks",
        type: "fill",
        source: "nyc",
        "source-layer": "park",
        paint: { "fill-color": "#bddfb4" },
      },
      {
        id: "buildings",
        type: "fill",
        source: "nyc",
        "source-layer": "building",
        paint: {
          "fill-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#ffcf16",
            "#dfdfda",
          ],
        },
      },
      {
        id: "hpd-footprints",
        type: "fill",
        source: "nyc",
        "source-layer": "building",
        layout: { visibility: "none" },
        paint: {
          "fill-color": ["coalesce", ["feature-state", "hpdColor"], "#c6c9ca"],
          "fill-outline-color": "#36313380",
        },
      },
      {
        id: "inspection-lots",
        type: "fill",
        source: "reports",
        filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!", ["has", "parcel"]]],
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.52,
          "fill-outline-color": ["get", "color"],
        },
      },
      {
        id: "development-lots",
        type: "fill",
        source: "reports",
        filter: ["has", "parcel"],
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.52,
          "fill-outline-color": ["get", "color"],
        },
      },
      {
        id: "development-focus-edge",
        type: "line",
        source: "reports",
        filter: ["in", ["get", "parcel"], ["literal", ["selected", "pinned"]]],
        layout: { "line-join": "round" },
        paint: {
          "line-color": ["case", ["==", ["get", "parcel"], "selected"], "#211b0c", "#fff"],
          "line-width": 4,
        },
      },
      {
        id: "development-focus",
        type: "line",
        source: "reports",
        filter: ["in", ["get", "parcel"], ["literal", ["selected", "pinned"]]],
        layout: { "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 2.2 },
      },
      ...[true, false].map((edge) => ({
        id: edge ? "curb" : "street",
        type: "line" as const,
        source: "nyc",
        "source-layer": "road",
        layout: { "line-cap": "round" as const, "line-join": "round" as const },
        paint: {
          "line-color": edge ? "#d2d2cd" : "#fff",
          "line-width": streetWidth(edge ? 1.4 : 0),
        },
      })),
      {
        id: "selected-outline",
        type: "line",
        source: "nyc",
        "source-layer": "building",
        paint: {
          "line-color": "#111",
          "line-width": 2,
          "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0],
        },
      },
      ...["busRoutes", "subwayRoutes"].map((id) => ({
        id,
        source: id,
        type: "line" as const,
        layout: { "line-cap": "round" as const, "line-join": "round" as const },
        paint: {
          "line-color": ["get", "color"] as ExpressionSpecification,
          "line-width": ["get", "width"] as ExpressionSpecification,
          "line-opacity": 0.88,
        },
      })),
      ...[true, false].map((outline) => ({
        id: outline ? "route-focus-outline" : "route-focus",
        source: "routeFocus",
        type: "line" as const,
        layout: { "line-cap": "round" as const, "line-join": "round" as const },
        paint: {
          "line-color": outline ? "#fff" : (["get", "color"] as ExpressionSpecification),
          "line-width": ["+", ["get", "width"], outline ? 3 : 0] as ExpressionSpecification,
        },
      })),
      {
        id: "street-names",
        type: "symbol",
        source: "nyc",
        "source-layer": "road",
        minzoom: 12,
        filter: [
          "all",
          [">=", ["get", "width"], ["step", ["zoom"], 65, 13, 18]],
          ["!=", ["get", "name"], "CONNECTOR"],
          ["!", ["in", "RAMP", ["get", "name"]]],
        ],
        layout: {
          "symbol-placement": "line",
          "symbol-spacing": 240,
          "text-field": ["get", "name"],
          "text-font": ["Archivo", "Arial"],
          "text-size": 11,
        },
        paint: { "text-color": "#565653", "text-halo-color": "#fff", "text-halo-width": 1.4 },
      },
      {
        id: "park-names",
        type: "symbol",
        source: "nyc",
        "source-layer": "park",
        minzoom: 14,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Archivo", "Arial"],
          "text-size": 12,
        },
        paint: { "text-color": "#245b37", "text-halo-color": "#dbead2", "text-halo-width": 1.5 },
      },
      {
        id: "radius",
        type: "fill",
        source: "scope",
        paint: { "fill-color": "#111", "fill-opacity": 0.025 },
      },
      {
        id: "boundary",
        type: "line",
        source: "scope",
        paint: { "line-color": "#111", "line-width": 2, "line-dasharray": [4, 2.5] },
      },
      {
        id: "sign-lines",
        type: "line",
        source: "reports",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": ["get", "weight"] },
      },
      {
        id: "evidence",
        type: "circle",
        filter: ["all", ["==", ["geometry-type"], "Point"], ["!", ["has", "station"]]],
        source: "reports",
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["get", "radius"],
          "circle-stroke-width": ["get", "weight"],
          "circle-stroke-color": ["coalesce", ["get", "stroke"], "#fff"],
        },
      },
      {
        id: "mta-stations",
        type: "symbol",
        source: "reports",
        filter: ["has", "station"],
        layout: {
          "icon-image": "mta-station",
          "icon-size": ["/", ["get", "radius"], 12],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      },
      {
        id: "report-counts",
        type: "symbol",
        source: "reports",
        filter: ["has", "count"],
        layout: {
          "text-field": ["to-string", ["get", "count"]],
          "text-font": ["Archivo", "Arial"],
          "text-size": 12,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: { "text-color": "white" },
      },
    ],
  }
}
function coords(at: Position): [number, number] {
  return [at.longitude, at.latitude]
}

/** Avoid waiting for a second scroll event to distinguish mice from trackpads. */
function vectorWheelZoom(map: GLMap) {
  let target = map.getZoom()
  let last = -Infinity
  const canvas = map.getCanvas()
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (!event.deltaY) return
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const around = map.unproject([event.clientX - rect.left, event.clientY - rect.top])
      const pixels =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1)
      const delta = Math.max(-1, Math.min(1, -pixels / (event.ctrlKey ? 60 : 100)))
      const zoom = map.getZoom()
      const now = performance.now()
      const continuing = now - last < 100 && map.isZooming() && (target - zoom) * delta > 0
      last = now
      target = Math.max(
        map.getMinZoom(),
        Math.min(map.getMaxZoom(), (continuing ? target : zoom) + delta),
      )
      if (target === zoom) return
      const direct = Math.abs(pixels) < 32 || event.ctrlKey
      map.easeTo({ around, zoom: direct ? target : zoom + (target - zoom) * 0.22, duration: 0 })
      if (!direct)
        map.easeTo({ around, zoom: target, duration: 85, easing: (t) => 1 - (1 - t) ** 2 })
    },
    { passive: false },
  )
}

/** Rotate the vector camera around its center, preserving zoom and 3D pitch. */
function setupMapCompass(map: GLMap) {
  const compass = document.getElementById("map-compass")!
  const north = document.getElementById("north")!
  const needle = north.querySelector("svg")!
  const turn = (degrees: number) => map.setBearing(map.getBearing() + degrees)
  compass.querySelector("button:first-child")!.addEventListener("click", () => turn(-15))
  compass.querySelector("button:last-child")!.addEventListener("click", () => turn(15))
  compass.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    turn(event.key === "ArrowLeft" ? -15 : 15)
  }
  let start = 0
  let bearing = 0
  let dragged = false
  north.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return
    north.setPointerCapture(event.pointerId)
    start = event.clientX
    bearing = map.getBearing()
    dragged = false
  }
  north.onpointermove = (event) => {
    if (!north.hasPointerCapture(event.pointerId)) return
    const dx = event.clientX - start
    if (!dragged && Math.abs(dx) < 3) return
    dragged = true
    map.setBearing(bearing + dx)
  }
  north.onclick = (event) => {
    if (!dragged || !event.detail) map.resetNorth()
  }
  map.on("rotate", () => {
    needle.style.transform = `rotate(${-map.getBearing()}deg)`
  })
  compass.hidden = false
}

/** WebGL camera, local glyphs and tiled NYC geometry; evidence stays browser-local. */
export async function vectorMap(
  choices: BuildingChoices,
  sourceButton: string,
  osmCredit: string,
): Promise<InvestigationMap> {
  const manifest = await fetch("/nyc/vector.json")
  const { sha256 } = await manifest.json()
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Missing vector release")
  const archive = new PMTiles(archiveSource(sha256))
  await archive.getHeader()
  const protocol = new Protocol()
  protocol.add(archive)
  addProtocol("pmtiles", protocol.tile)
  const map = new GLMap({
    container: "map",
    style: style(sha256),
    center: coords(homeView),
    zoom: homeView.zoom,
    minZoom: 12,
    maxZoom: 18,
    maxBounds: [
      [-74.3, 40.44],
      [-73.66, 40.96],
    ],
    renderWorldCopies: false,
    dragRotate: false,
    scrollZoom: false,
    pitchWithRotate: false,
    maxPitch: 0,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio: Math.min(2, devicePixelRatio),
  })
  map.touchZoomRotate.disableRotation()
  vectorWheelZoom(map)
  map.addControl(new NavigationControl({ showCompass: false }), "top-right")
  setupMapCompass(map)
  map.addControl(new ScaleControl({ unit: "metric" }))
  const credit = document.createElement("div")
  credit.className = "maplibregl-ctrl vector-credit"
  credit.innerHTML =
    '<a href="/maplibre-license.txt" target="_blank" rel="noreferrer">MapLibre</a> · ' +
    sourceButton
  const osm = document.createElement("span")
  osm.innerHTML = " · " + osmCredit
  osm.hidden = true
  credit.append(osm)
  map.addControl({ onAdd: () => credit, onRemove: () => credit.remove() }, "bottom-right")
  const notice = document.getElementById("notice")!
  map.on("error", (e) => {
    console.warn("Vector map error", e.error)
    notice.hidden = false
  })
  const groups = new Map<string, MapEvidence[]>()
  const routes = new Map<RouteLayer, RouteOverlay>()
  function paintRoutes(
    id: RouteLayer | "routeFocus",
    strokes: RouteOverlay["strokes"] = id === "routeFocus" ? [] : (routes.get(id)?.strokes ?? []),
  ) {
    if (!loaded) return
    map.getSource<GeoJSONSource>(id)!.setData({
      type: "FeatureCollection",
      features: strokes.map(({ lines, color, width }) => ({
        type: "Feature",
        properties: { color, width },
        geometry: { type: "MultiLineString", coordinates: lines },
      })),
    })
  }
  let displayed: MapEvidence[] = []
  let revision = 0
  let frame = 0
  let loaded = false
  let cityLayer: ReturnType<typeof setupNyc3dView> | undefined
  let tintedLayer: ReturnType<NonNullable<typeof cityLayer>>
  let parcelAt: ReturnType<typeof buildingParcelIndex> | undefined
  let lastParcel: MapEvidence | undefined
  const parcelLayers = ["development-lots", "development-focus-edge", "development-focus"]
  function syncBuildingTints() {
    const layer = cityLayer?.()
    const parcels = groups.get("city:development")
    const next = parcels?.length ? layer : undefined
    if (next === tintedLayer && (!next || lastParcel === parcels?.[0])) return
    if (next !== tintedLayer)
      for (const id of parcelLayers)
        map.setLayoutProperty(id, "visibility", next ? "none" : "visible")
    tintedLayer = next
    lastParcel = parcels?.[0]
    const lookup = next && parcels ? buildingParcelIndex(parcels) : undefined
    parcelAt = lookup
    // Installed by the pinned Tiltshift build adapter in build.mjs.
    const renderer = layer as
      | (typeof layer & { setParcelTint(fn?: (x: number, y: number) => string | undefined): void })
      | undefined
    renderer?.setParcelTint(lookup ? (x, y) => lookup(x, y)?.color : undefined)
  }
  const lookupBin = createTiltshiftBinLookup(sha256)
  let selected = ""
  let highlighted = ""
  let bounds: [[number, number], [number, number]] | undefined
  let ring: number[][] = []
  let center: Position | undefined
  let scope: number | null = null
  let radiusLabel: Marker | undefined
  const markers: Marker[] = []
  const popup = new Popup({ maxWidth: "min(300px,85vw)", offset: 8, focusAfterOpen: false })
  let busFocus: ((services: string[]) => void) | undefined
  let focusedBus: RouteOverlay | undefined
  const focusRoutes = setupRouteFocus((strokes, layer, services, overlay) => {
    if (!loaded) return
    const bus = layer === "busRoutes" && strokes.length > 0
    focusedBus = bus ? overlay : undefined
    map.setLayoutProperty("busRoutes", "visibility", bus ? "none" : "visible")
    map.getContainer().classList.toggle("bus-stop-focus", bus)
    busFocus?.(bus ? (services ?? []) : [])
    for (const id of ["busRoutes", "subwayRoutes"])
      map.setPaintProperty(id, "line-opacity", !bus && strokes.length ? 0.2 : 0.88)
    paintRoutes("routeFocus", strokes)
  })
  popup.on("close", () => focusRoutes())
  function openEvidence(at: Position, content: HTMLElement) {
    popup.setLngLat(coords(at)).setDOMContent(content).addTo(map)
    focusRoutes(content)
  }
  function updatePoints() {
    if (frame || !loaded) return
    frame = requestAnimationFrame(() => {
      frame = 0
      syncBuildingTints()
      displayed = Array.from(groups, ([name, points]) =>
        (focusedBus && name === "nearby-bus") || (tintedLayer && name === "city:development")
          ? []
          : points,
      ).flat()
      revision++
      osm.hidden = ![...groups].some(
        ([key, points]) =>
          (key === "amenities" || (key.startsWith("places-") && key !== "places-Subway")) &&
          points.length,
      )
      map.getSource<GeoJSONSource>("reports")!.setData({
        type: "FeatureCollection",
        features: displayed.map(
          ({ at, color, radius, weight, count, line, station, stroke, lots, parcel }, id) => ({
            type: "Feature",
            geometry: lots
              ? { type: "MultiPolygon", coordinates: lots }
              : line
                ? { type: "LineString", coordinates: line.map(coords) }
                : { type: "Point", coordinates: coords(at) },
            properties: {
              id,
              color,
              radius,
              weight,
              revision,
              ...(parcel ? { parcel } : {}),
              ...(count ? { count } : {}),
              ...(station ? { station } : {}),
              ...(stroke ? { stroke } : {}),
            },
          }),
        ),
      })
    })
  }
  function updateSelection() {
    if (!loaded) return
    if (highlighted)
      map.removeFeatureState(
        { source: "nyc", sourceLayer: "building", id: highlighted },
        "selected",
      )
    highlighted = selected
    if (selected)
      map.setFeatureState(
        { source: "nyc", sourceLayer: "building", id: selected },
        { selected: true },
      )
    map.getSource<GeoJSONSource>("scope")!.setData({
      type: "FeatureCollection",
      features: ring.length
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: { type: "Polygon", coordinates: [ring] },
            },
          ]
        : [],
    })
  }
  let heat: CitySurface | undefined
  let housing: FootprintLayer | undefined
  const paintedBins = new Set<string>()
  // Apply colors only to loaded footprints after camera movement and tile loading settle.
  function paintFootprints() {
    if (!loaded || !housing || map.getZoom() < 14) return
    const visible = new Set<string>()
    for (const feature of map.queryRenderedFeatures({ layers: ["buildings"] })) {
      const bin = String(feature.properties.bin)
      visible.add(bin)
      if (paintedBins.has(bin)) continue
      map.setFeatureState(
        { source: "nyc", sourceLayer: "building", id: bin },
        { hpdColor: housing.color(bin) },
      )
      paintedBins.add(bin)
    }
    for (const bin of paintedBins)
      if (!visible.has(bin)) {
        map.removeFeatureState({ source: "nyc", sourceLayer: "building", id: bin }, "hpdColor")
        paintedBins.delete(bin)
      }
  }
  map.on("idle", paintFootprints)
  let inspect: ((at: Position) => HTMLElement | undefined) | undefined
  function refreshGroundLayers() {
    syncBuildingTints()
    updatePoints()
    const illustrated = !!map.getLayer("nyc-3d")
    // Project street names upright so distant labels don't flatten into the terrain.
    map.setLayoutProperty("street-names", "text-pitch-alignment", illustrated ? "viewport" : "auto")
    map.setLayoutProperty("street-names", "text-size", illustrated ? 12 : 11)
    map.setLayoutProperty("street-names", "symbol-spacing", illustrated ? 340 : 240)
    map.setPaintProperty("street-names", "text-color", illustrated ? "#242729" : "#565653")
    for (const id of ["curb", "street", "selected-outline"])
      map.setLayoutProperty(id, "visibility", illustrated ? "none" : "visible")
    map.setLayoutProperty(
      "hpd-footprints",
      "visibility",
      housing && !illustrated ? "visible" : "none",
    )
    // The 3D layer sits below the existing overlay. Keep its GPU texture on mode changes.
    if (heat && map.getLayer("city-heatmap")) {
      const polygons = "polygons" in heat
      map.setPaintProperty(
        "city-heatmap",
        polygons ? "fill-opacity" : "raster-opacity",
        overlayOpacity(illustrated, polygons),
      )
    }
  }
  function overlayOpacity(
    illustrated: boolean,
    polygons: boolean,
  ): number | ExpressionSpecification {
    if (!illustrated) return polygons ? 0.76 : 1
    // The raster already has per-pixel alpha. Preserve the scale at city zooms,
    // then reveal more of the illustrated roofs and facades at street level.
    return [
      "interpolate",
      ["linear"],
      ["zoom"],
      13,
      polygons ? 0.7 : 0.88,
      15,
      polygons ? 0.46 : 0.57,
      17,
      polygons ? 0.29 : 0.36,
    ]
  }
  function paintHeat() {
    if (!loaded) return
    const illustrated = !!map.getLayer("nyc-3d")
    map.setPaintProperty("curb", "line-color", heat ? heatmapRoads.color : "#d2d2cd")
    map.setPaintProperty("street", "line-color", heat ? heatmapRoads.color : "#fff")
    map.setPaintProperty(
      "curb",
      "line-opacity",
      heat ? ["interpolate", ["linear"], ["zoom"], 12, 0, 14, heatmapRoads.curbOpacity] : 1,
    )
    map.setPaintProperty(
      "street",
      "line-opacity",
      heat
        ? [
            "interpolate",
            ["linear"],
            ["zoom"],
            12,
            [
              "case",
              [">=", ["get", "width"], heatmapRoads.avenueWidth],
              heatmapRoads.avenueOpacity,
              heatmapRoads.sideStreetOpacity,
            ],
            13,
            heatmapRoads.closeOpacity,
          ]
        : 1,
    )
    if (map.getLayer("city-heatmap")) map.removeLayer("city-heatmap")
    if (map.getSource("city-heatmap")) map.removeSource("city-heatmap")
    if (!heat) return
    if ("polygons" in heat) {
      map.addSource("city-heatmap", {
        type: "geojson",
        tolerance: 0,
        data: {
          type: "FeatureCollection",
          features: heat.polygons.map(({ rings, color }) => ({
            type: "Feature",
            properties: { color },
            geometry: { type: "Polygon", coordinates: rings },
          })),
        },
      })
      map.addLayer(
        {
          id: "city-heatmap",
          source: "city-heatmap",
          type: "fill",
          paint: {
            "fill-color": ["get", "color"],
            "fill-outline-color": "#155366",
            "fill-opacity": overlayOpacity(illustrated, true),
          },
        },
        "hpd-footprints",
      )
      return
    }
    const [w, s, e, n] = heat.bounds
    map.addSource("city-heatmap", {
      type: "canvas",
      canvas: heat.canvas,
      animate: false,
      coordinates: [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ],
    })
    map.addLayer(
      {
        id: "city-heatmap",
        type: "raster",
        source: "city-heatmap",
        paint: { "raster-fade-duration": 0, "raster-opacity": overlayOpacity(illustrated, false) },
      },
      "hpd-footprints",
    )
  }
  map.once("load", () => {
    const logo = new Image()
    logo.onload = () => map.addImage("mta-station", logo, { pixelRatio: 3 })
    logo.src = "/mta-station.svg"
    loaded = true
    cityLayer = setupNyc3dView(map, credit, () => {
      if (!map.getLayer("nyc-3d") && popup.getElement()?.querySelector(".model-bin")) popup.remove()
      refreshGroundLayers()
    })
    for (const id of routes.keys()) paintRoutes(id)
    if (housing) map.setLayoutProperty("hpd-footprints", "visibility", "visible")
    paintHeat()
    updateSelection()
    updatePoints()
  })
  map.on("click", (event) => {
    if (!loaded) return
    const features = map.queryRenderedFeatures(event.point, {
      layers: ["mta-stations", "evidence", "sign-lines", "inspection-lots", "buildings"],
    })
    // In pitched views a roof can cover a different parcel. Query the model's
    // ground anchor for lot selection; building evidence still requires a BIN.
    const anchor = tintedLayer?.buildingAt(event.point)?.center
    if (parcelAt && (!features[0] || features[0].layer.id === "buildings")) {
      const parcel = anchor
        ? parcelAt(anchor[0], anchor[1])
        : parcelAt(event.lngLat.lng, event.lngLat.lat)
      if (parcel) {
        openEvidence(
          { latitude: event.lngLat.lat, longitude: event.lngLat.lng },
          typeof parcel.popup === "function" ? parcel.popup() : parcel.popup,
        )
        return
      }
    }
    const lot =
      !tintedLayer && groups.get("city:development")?.length
        ? map.queryRenderedFeatures(event.point, {
            layers: ["development-lots"],
          })[0]
        : undefined
    const hit = features[0]?.layer.id === "buildings" ? (lot ?? features[0]) : (features[0] ?? lot)
    if (
      hit?.layer.id === "mta-stations" ||
      hit?.layer.id === "evidence" ||
      hit?.layer.id === "sign-lines" ||
      hit?.layer.id === "development-lots" ||
      hit?.layer.id === "inspection-lots"
    ) {
      if (hit.properties.revision !== revision) return
      const point = displayed[hit.properties.id]
      if (point)
        openEvidence(
          point.lots ? { latitude: event.lngLat.lat, longitude: event.lngLat.lng } : point.at,
          typeof point.popup === "function" ? point.popup() : point.popup,
        )
    } else {
      const at = { latitude: event.lngLat.lat, longitude: event.lngLat.lng }
      const route =
        (routes.size || focusedBus) && inspectRoutes(routes, at, adapter.worldPixels(), focusedBus)
      if (route) {
        popup.setLngLat(event.lngLat).setDOMContent(route).addTo(map)
        return
      }
      // An illustrated roof can project across the footprint of another BIN.
      const illustrated = !!map.getLayer("nyc-3d")
      const info = inspect?.(at)
      const layer = cityLayer?.()
      const model = layer?.buildingAt(event.point)
      const bin = illustrated ? undefined : hit?.properties.bin
      if (!info && !bin && !model) return
      const body = document.createElement("div")
      function showBuilding(bin: string) {
        if (housing) body.append(housing.inspect(bin))
        const content = document.createElement("div")
        content.className = "building-choices"
        body.append(content)
        choices(bin, content)
      }
      if (bin) showBuilding(String(bin))
      if (info) body.append(info)
      popup.setLngLat(event.lngLat).setDOMContent(body).addTo(map)
      if (layer && model) {
        const highlight = layer.highlightBuilding(model, { color: "#ffce29" })
        popup.once("close", () => highlight.remove())
        const status = document.createElement("div")
        status.className = "model-bin"
        status.textContent = "Checking building records…"
        body.prepend(status)
        void lookupBin(model)
          .then((citation) => {
            if (!body.isConnected || cityLayer?.() !== layer) return
            if (!citation) {
              status.textContent =
                map.getZoom() < 17
                  ? "Zoom in to check this building."
                  : "No verified BIN for this model."
              return
            }
            const [number, footprint] = citation
            status.textContent = `BIN ${number} · NYC footprint ${footprint}`
            showBuilding(String(number))
          })
          .catch(() => {
            status.textContent = "Building records unavailable. Try again."
          })
      }
    }
  })
  const adapter: InvestigationMap = {
    onBusFocus(listener) {
      busFocus = listener
    },
    routes(id, overlay) {
      if (routes.delete(id)) popup.remove()
      if (overlay) routes.set(id, overlay)
      paintRoutes(id)
    },
    footprints(layer) {
      if (housing) popup.remove()
      housing = layer
      if (!loaded) return
      for (const bin of paintedBins)
        map.removeFeatureState({ source: "nyc", sourceLayer: "building", id: bin }, "hpdColor")
      paintedBins.clear()
      map.setLayoutProperty(
        "hpd-footprints",
        "visibility",
        housing && !map.getLayer("nyc-3d") ? "visible" : "none",
      )
      paintFootprints()
    },
    heatmap(surface, listener) {
      if (heat) popup.remove()
      heat = surface
      inspect = listener
      paintHeat()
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
      map.resize()
      map.jumpTo({ center: [longitude, latitude], zoom })
    },
    onMove(listener) {
      map.on("moveend", listener)
      map.on("resize", listener)
    },
    reset() {
      center = undefined
      scope = null
      radiusLabel?.remove()
      popup.remove()
      for (const marker of markers.splice(0)) marker.remove()
      for (const key of groups.keys())
        if (key !== "city" && !key.startsWith("city:")) groups.delete(key)
      bounds = undefined
      selected = ""
      ring = []
      updatePoints()
      updateSelection()
    },
    investigate(at, address, bin) {
      map.resize()
      selected = bin
      center = at
      const pin = document.createElement("div")
      pin.className = "pin"
      pin.title = address
      markers.push(
        new Marker({ element: pin, anchor: "bottom", offset: [0, -6] })
          .setLngLat(coords(at))
          .addTo(map),
      )
      this.showRadius(null)
    },
    screenPoint(at) {
      return map.project(coords(at))
    },
    worldPixels() {
      return 512 * 2 ** map.getZoom()
    },
    showRadius(meters) {
      if (!center || (bounds && meters === scope)) return
      radiusLabel?.remove()
      scope = meters
      const radius = meters ?? 250
      const [lng, lat] = coords(center)
      const dy = ((radius / 6371008.8) * 180) / Math.PI,
        dx = dy / Math.cos((lat * Math.PI) / 180)
      bounds = [
        [lng - dx, lat - dy],
        [lng + dx, lat + dy],
      ]
      ring = !meters
        ? []
        : Array.from({ length: 129 }, (_, i) => [
            lng + dx * Math.cos((i * Math.PI) / 64),
            lat + dy * Math.sin((i * Math.PI) / 64),
          ])
      updateSelection()
      this.recenter()
      if (!meters) return
      const label = document.createElement("div")
      label.className = "radius-label"
      label.textContent = `${radius} m`
      radiusLabel = new Marker({ element: label }).setLngLat([lng, lat + dy]).addTo(map)
    },
    recenter() {
      popup.remove()
      if (bounds) map.fitBounds(bounds, { padding: 22, maxZoom: 17, animate: false })
    },
    closeLotPopup() {
      if (popup.getElement()?.querySelector(".lot-popup")) popup.remove()
    },
    closeInspectionHistory() {
      if (popup.getElement()?.querySelector(".inspection-history")) popup.remove()
    },
    locate(at, content) {
      map.jumpTo({ center: coords(at), zoom: 17 })
      openEvidence(at, content)
    },
    group(name) {
      const points: MapEvidence[] = []
      groups.set(name, points)
      return {
        clear() {
          points.length = 0
          updatePoints()
        },
        add(point) {
          points.push(point)
          updatePoints()
        },
      }
    },
  }
  return adapter
}
