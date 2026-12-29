import * as L from "leaflet"
import { heatmapRoads, type CitySurface } from "./city-heatmap"
import type { FootprintLayer } from "./hpd-footprint-layer"

type Coord = [number, number]
type Feature = [
  id: number,
  kind: "park" | "road" | "building",
  name: string,
  width: number,
  shape: Coord[][],
  footprintId?: string,
]
type Block = { feature: Feature; west: number; east: number; south: number; north: number }[]
function indexFeatures(features: Feature[]): Block {
  return features.map((feature) => {
    let west = Infinity,
      east = -Infinity,
      south = Infinity,
      north = -Infinity
    for (const line of feature[4])
      for (const [lng, lat] of line) {
        west = Math.min(west, lng)
        east = Math.max(east, lng)
        south = Math.min(south, lat)
        north = Math.max(north, lat)
      }
    return { feature, west, east, south, north }
  })
}
async function geometry<T>(name: string): Promise<T> {
  const response = await fetch(`/nyc/${name}.bin`)
  if (!response.ok || !response.body) throw new Error("NYC geometry unavailable")
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json()
}
async function index(name: string) {
  const response = await fetch(`/nyc/${name}.json`)
  return new Set<string>(response.ok ? await response.json() : [])
}

/** Keep streets painted beyond the viewport while Leaflet translates the map during a drag. */
export async function drawBasemap(
  map: L.Map,
  notice: HTMLElement,
  heatmap: () => CitySurface | undefined,
  footprints: () => FootprintLayer | undefined,
  selectBuilding: (bin: string | undefined, at: L.LatLng) => void,
) {
  const detail = L.DomUtil.create("canvas", "city", map.getPane("tilePane"))
  const preview = document.createElement("canvas")
  preview.className = "city"
  let detailCenter: L.Point | undefined
  let detailZoom = 0
  let detailWidth = 0
  let detailHeight = 0
  let selected = ""
  map.on("buildingchange", (e) => {
    selected = (e as L.LeafletEvent & { bin: string }).bin
  })
  const [land, streets, buildings] = await Promise.all([
    geometry<Coord[][][]>("land"),
    index("streets"),
    index("buildings"),
  ])
  if (!streets.size) throw new Error("Missing street index")
  // Project the city coastline once. Local coordinates retain precision at high zoom.
  const reference = map.project([40.7, -74], 16)
  const projected = new WeakMap<Coord[][], Path2D>()
  function projectPath(shape: Coord[][], closed = true) {
    const cached = projected.get(shape)
    if (cached) return cached
    const path = new Path2D()
    for (const line of shape) {
      for (const [i, [lng, lat]] of line.entries()) {
        const p = map.project([lat, lng], 16).subtract(reference)
        if (i === 0) path.moveTo(p.x, p.y)
        else path.lineTo(p.x, p.y)
      }
      if (closed) path.closePath()
    }
    projected.set(shape, path)
    return path
  }
  const coastline = land.map((shape) => projectPath(shape))
  const outlines = new Map<string, Path2D>()
  let warmup = 0
  // Prepare nearby street paths between interactions so a zoom-out doesn't
  // have to project every newly visible block in the same animation frame.
  function prepareZoomOut() {
    if (!overviewReady || !window.requestIdleCallback) return
    const bounds = map.getBounds().pad(1.25)
    const queue: string[] = []
    for (let x = Math.floor(bounds.getWest() * 50); x <= bounds.getEast() * 50; x++)
      for (let y = Math.floor(bounds.getSouth() * 50); y <= bounds.getNorth() * 50; y++) {
        const key = `${x}_${y}`
        if (overview[key] && !outlines.has(key)) queue.push(key)
      }
    function prepare(deadline: IdleDeadline) {
      if (moving || zooming) return
      const start = performance.now()
      while (queue.length && deadline.timeRemaining() > 1 && performance.now() - start < 3)
        streetOutline(queue.pop()!)
      if (queue.length) warmup = requestIdleCallback(prepare)
    }
    if (warmup) cancelIdleCallback(warmup)
    if (queue.length) warmup = requestIdleCallback(prepare)
  }
  let overview: Record<string, number[]> = {}
  let overviewReady = false
  function streetOutline(key: string) {
    const cached = outlines.get(key)
    if (cached) return cached
    const coords = overview[key]
    if (!coords) return
    const path = new Path2D()
    for (let i = 0; i < coords.length;) {
      const count = coords[i++]!
      for (let j = 0; j < count; j++) {
        const lng = coords[i++]! / 1e5 - 74,
          lat = coords[i++]! / 1e5 + 40.7
        const p = map.project([lat, lng], 16).subtract(reference)
        if (j === 0) path.moveTo(p.x, p.y)
        else path.lineTo(p.x, p.y)
      }
    }
    outlines.set(key, path)
    return path
  }
  const cache = new Map<string, Block>()
  const loading = new Map<string, Promise<void>>()
  let painted: L.Point | undefined
  let paintedZoom = 0
  let paintedMargin = 0
  let paintedSize = L.point(0, 0)
  let scaled = false
  let revision = 0
  let frame = 0
  let moving = false
  let zooming = false
  let pinching = false
  let settle = 0
  let needsDetail = false
  let hitTest: (at: L.LatLng) => string | undefined = () => undefined
  map.on("click", (e) => {
    const bin = hitTest(e.latlng)
    selectBuilding(bin, e.latlng)
  })
  function marginPixels(zoom: number, preview: boolean) {
    // Wide views contain many thousands of features. Reserve the large drag
    // buffer for the cheap overview and close-up building views.
    if (!preview && overviewReady && zoom < 17) return zoom < 15 ? 96 : 160
    return Math.min(512, Math.max(320, Math.ceil(map.getSize().x * 0.45)))
  }
  function paintNow() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    void render(moving).catch(() => {
      notice.hidden = false
    })
  }
  function schedule() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      paintNow()
    })
  }
  function pan(event: L.LeafletEvent & { pinch?: boolean }) {
    if (event.pinch) pinching = true
    if (event.type === "moveend") pinching = false
    moving = true
    clearTimeout(settle)
    // A paused drag should also recover labels and footprints before pointer-up.
    if (!zooming && !pinching)
      settle = window.setTimeout(() => {
        moving = false
        if (needsDetail) schedule()
      }, 32)
    if (!painted) return schedule()
    if (paintedZoom !== map.getZoom() || scaled) {
      // Reuse the existing bitmap until a viewport edge reaches its buffer.
      // All Leaflet overlays follow the same fractional map zoom.
      const scale = map.getZoomScale(map.getZoom(), paintedZoom)
      const delta = painted.multiplyBy(scale).subtract(map.project(map.getCenter()))
      const half = paintedSize.multiplyBy(scale / 2)
      const size = map.getSize()
      if (
        half.x >= size.x / 2 + Math.abs(delta.x) + 1 &&
        half.y >= size.y / 2 + Math.abs(delta.y) + 1
      ) {
        const surface = preview.isConnected ? preview : detail
        const position = size.divideBy(2).add(delta).subtract(half)
        surface.style.transformOrigin = "0 0"
        L.DomUtil.setTransform(surface, map.containerPointToLayerPoint(position), scale)
        scaled = true
        needsDetail = true
        return
      }
      return paintNow()
    }
    const offset = map.project(map.getCenter()).subtract(painted)
    const distance = Math.max(Math.abs(offset.x), Math.abs(offset.y))
    // Leaflet has already translated the pane. Deferring a large motion by even
    // one animation frame exposes the canvas edge to the compositor.
    if (distance >= paintedMargin * 0.8) return paintNow()
    if (distance >= paintedMargin * 0.4) schedule()
  }
  async function render(inMotion = false) {
    const current = ++revision
    const zoom = map.getZoom()
    const detailMargin = marginPixels(zoom, false)
    const size = map.getSize()
    const center = map.project(map.getCenter(), zoom)
    const quick =
      inMotion &&
      detailCenter !== undefined &&
      overviewReady &&
      (zoom < 16.5 ||
        detailZoom !== zoom ||
        needsDetail ||
        center.distanceTo(detailCenter) > detailMargin)
    const margin = quick ? marginPixels(zoom, true) : detailMargin
    if (quick) needsDetail = true
    const surface = quick ? preview : detail
    const origin = center.subtract(size.divideBy(2))
    const padding = L.point(detailMargin + 32, detailMargin + 32)
    const bounds = L.latLngBounds(
      map.unproject(origin.subtract(padding), zoom),
      map.unproject(origin.add(size).add(padding), zoom),
    )
    const pending: Promise<void>[] = []
    const missingStreets: string[] = []
    const tiles: Block[] = []
    const ratio = map.getZoomScale(zoom, detailZoom)
    const delta = detailCenter?.multiplyBy(ratio).subtract(center)
    const oldWidth = detailWidth * ratio
    const oldHeight = detailHeight * ratio
    const covered =
      quick &&
      delta &&
      oldWidth >= size.x + 2 * (margin + Math.abs(delta.x)) &&
      oldHeight >= size.y + 2 * (margin + Math.abs(delta.y))
    if (quick && !covered) {
      const buffer = L.point(margin + 32, margin + 32)
      const nw = map.unproject(origin.subtract(buffer), zoom)
      const se = map.unproject(origin.add(size).add(buffer), zoom)
      for (let x = Math.floor(nw.lng * 50); x <= Math.floor(se.lng * 50); x++)
        for (let y = Math.floor(se.lat * 50); y <= Math.floor(nw.lat * 50); y++) {
          const key = `${x}_${y}`
          if (overview[key]) missingStreets.push(key)
        }
    }
    if (!quick || (!zooming && !pinching))
      for (let x = Math.floor(bounds.getWest() * 50); x <= Math.floor(bounds.getEast() * 50); x++) {
        for (
          let y = Math.floor(bounds.getSouth() * 50);
          y <= Math.floor(bounds.getNorth() * 50);
          y++
        ) {
          const key = `${x}_${y}`
          for (const layer of ["streets", "buildings"]) {
            if (layer === "streets" ? !streets.has(key) : zoom < 15 || !buildings.has(key)) continue
            const file = `${layer}-${key}`
            const block = cache.get(file)
            if (block) {
              cache.delete(file)
              cache.set(file, block)
              if (!quick) tiles.push(block)
              continue
            }
            if (!quick && layer === "streets") missingStreets.push(key)
            let fetchBlock = loading.get(file)
            if (!fetchBlock) {
              fetchBlock = geometry<Feature[]>(file)
                .then((features) => {
                  cache.set(file, indexFeatures(features))
                })
                .finally(() => loading.delete(file))
              loading.set(file, fetchBlock)
            }
            pending.push(fetchBlock)
          }
        }
      }
    if (pending.length && !quick) {
      const ready = Promise.all(pending)
        .then(() => {
          if (current === revision) schedule()
        })
        .catch(() => {
          if (current === revision) notice.hidden = false
        })
      // Keep the complete previous frame while it still covers the visible area.
      if (
        scaled ||
        (!painted && !overviewReady) ||
        (painted && paintedZoom === zoom && center.distanceTo(painted) < margin * 0.7)
      )
        return ready
    }
    if (quick && pending.length) void Promise.allSettled(pending)
    while (cache.size > Math.max(96, tiles.length + pending.length))
      cache.delete(cache.keys().next().value!)
    painted = center
    paintedZoom = zoom
    paintedMargin = margin
    paintedSize = size.add([margin * 2, margin * 2])
    scaled = false
    const features = new Map<number, Feature>()
    for (const tile of tiles)
      for (const { feature, west, east, south, north } of tile) {
        if (
          east < bounds.getWest() ||
          west > bounds.getEast() ||
          north < bounds.getSouth() ||
          south > bounds.getNorth()
        )
          continue
        features.set(feature[0], feature)
      }
    const width = map.getSize().x,
      height = map.getSize().y
    const dpr = Math.min(devicePixelRatio, 2)
    const w = Math.ceil((width + margin * 2) * dpr),
      h = Math.ceil((height + margin * 2) * dpr)
    if (surface.width !== w) surface.width = w
    if (surface.height !== h) surface.height = h
    surface.style.width = `${width + margin * 2}px`
    surface.style.height = `${height + margin * 2}px`
    L.DomUtil.setPosition(surface, map.containerPointToLayerPoint([-margin, -margin]))
    const ctx = surface.getContext("2d")!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (!covered) {
      ctx.fillStyle = "#a5d5ee"
      ctx.fillRect(0, 0, width + margin * 2, height + margin * 2)
    }
    ctx.translate(margin, margin)
    const project = ([lng, lat]: Coord) => map.project([lat, lng], zoom).subtract(origin)
    ctx.fillStyle = "#f1f0ea"
    const scale = Math.pow(2, zoom - 16)
    ctx.save()
    ctx.translate(reference.x * scale - origin.x, reference.y * scale - origin.y)
    ctx.scale(scale, scale)
    if (!covered) for (const path of coastline) ctx.fill(path, "evenodd")
    const heat = heatmap()
    function drawHeatmap() {
      if (!heat) return
      if ("polygons" in heat) {
        ctx.save()
        ctx.globalAlpha = 0.76
        ctx.lineWidth = 1 / scale
        ctx.strokeStyle = "#155366"
        for (const {
          rings,
          color,
          bounds: [w, s, e, n],
        } of heat.polygons) {
          if (
            w > bounds.getEast() ||
            s > bounds.getNorth() ||
            e < bounds.getWest() ||
            n < bounds.getSouth()
          )
            continue
          const path = projectPath(rings)
          ctx.fillStyle = color
          ctx.fill(path, "evenodd")
          ctx.stroke(path)
        }
        ctx.restore()
        return
      }
      const [west, south, east, north] = heat.bounds
      const nw = map.project([north, west], 16).subtract(reference)
      const se = map.project([south, east], 16).subtract(reference)
      ctx.drawImage(heat.canvas, nw.x, nw.y, se.x - nw.x, se.y - nw.y)
    }
    if (quick && delta) {
      if (!covered) drawHeatmap()
      drawOutlines(ctx, missingStreets, scale)
      ctx.restore()
      ctx.drawImage(
        detail,
        (width - oldWidth) / 2 + delta.x,
        (height - oldHeight) / 2 + delta.y,
        oldWidth,
        oldHeight,
      )
      if (detail.isConnected) detail.replaceWith(preview)
      return
    }
    detailCenter = center
    detailWidth = width + margin * 2
    detailHeight = height + margin * 2
    detailZoom = zoom
    needsDetail = false
    if (preview.isConnected) preview.replaceWith(detail)
    const pathTransform = ctx.getTransform()
    const labels: {
      name: string
      x: number
      y: number
      angle: number
      priority: number
      park: boolean
    }[] = []
    const paths: { path: Path2D; bin: string }[] = []
    hitTest = (at) => {
      const p = map.project(at, zoom).subtract(origin)
      ctx.save()
      ctx.setTransform(pathTransform)
      const bin = paths.find(({ path }) =>
        ctx.isPointInPath(path, (p.x + margin) * dpr, (p.y + margin) * dpr, "evenodd"),
      )?.bin
      ctx.restore()
      return bin
    }
    const housing = footprints()
    for (const [, kind, name, , shape] of features.values()) {
      if (kind === "road") continue
      if (kind === "building" && name) {
        const path = projectPath(shape)
        paths.push({ path, bin: name })
        if (housing) continue
        ctx.fillStyle = name === selected ? "#ffcf16" : "#dfdfda"
        ctx.fill(path, "evenodd")
        if (name === selected) {
          ctx.strokeStyle = "#111"
          ctx.lineWidth = 2 / scale
          ctx.stroke(path)
        }
        continue
      }
      ctx.fillStyle = kind === "park" ? "#bddfb4" : "#dfdfda"
      ctx.fill(projectPath(shape), "evenodd")
      if (kind === "park" && name) {
        const box = L.bounds(shape[0]!.map(project))
        if (box.getSize().x > 80 && box.getSize().y > 40)
          labels.push({ name, ...box.getCenter(), angle: 0, priority: 200, park: true })
      }
    }
    drawHeatmap()
    if (housing)
      for (const { path, bin } of paths) {
        ctx.fillStyle = housing.color(bin)
        ctx.fill(path, "evenodd")
        ctx.lineWidth = (bin === selected ? 2.5 : 0.65) / scale
        ctx.strokeStyle = bin === selected ? "#111" : "#36313380"
        ctx.stroke(path)
      }
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    drawOutlines(ctx, missingStreets, scale)
    // Leaflet zoom 13 matches MapLibre zoom 12 at the same ground scale.
    const zoomProgress = Math.min(1, Math.max(0, zoom - 13))
    const curbOpacity = Math.min(1, Math.max(0, (zoom - 13) / 2)) * heatmapRoads.curbOpacity
    for (const edge of [true, false]) {
      ctx.strokeStyle = heat ? heatmapRoads.color : edge ? "#d2d2cd" : "#fff"
      for (const [, kind, name, w, shape] of features.values()) {
        if (kind !== "road") continue
        const line = shape[0]!
        if (heat) {
          const opacity =
            w >= heatmapRoads.avenueWidth
              ? heatmapRoads.avenueOpacity
              : heatmapRoads.sideStreetOpacity
          ctx.globalAlpha = edge
            ? curbOpacity
            : opacity + (heatmapRoads.closeOpacity - opacity) * zoomProgress
        }
        ctx.lineWidth = (Math.max(1.3, Math.min(w * 0.21, 18) * scale) + (edge ? 1.4 : 0)) / scale
        ctx.stroke(projectPath(shape, false))
        if (edge || !name || w < 18 || name === "CONNECTOR" || name.includes("RAMP")) continue
        const a = project(line[0]!),
          b = project(line.at(-1)!)
        if (a.distanceTo(b) < 35) continue
        const angle = Math.atan((b.y - a.y) / (b.x - a.x))
        labels.push({
          name: name.toLowerCase().replace(/\b[a-z]/g, (s) => s.toUpperCase()),
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          angle,
          priority: w,
          park: false,
        })
      }
    }
    ctx.restore()
    const used = new Map<number, typeof labels>()
    const cell = 240
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    for (const l of labels.sort((a, b) => b.priority - a.priority)) {
      if (
        l.x < -margin ||
        l.y < -margin ||
        l.x > width + margin ||
        l.y > height + margin ||
        !Number.isFinite(l.angle)
      )
        continue
      const key = Math.floor(l.y / cell) * 10000 + Math.floor(l.x / cell)
      const neighbors = used.get(key)
      if (
        neighbors?.some((p) => {
          const min = p.name === l.name ? cell : Math.max(53, (l.name.length + p.name.length) * 2.8)
          return (p.x - l.x) ** 2 + (p.y - l.y) ** 2 < min * min
        })
      )
        continue
      for (const offset of [-10000, 0, 10000])
        for (const dx of [-1, 0, 1]) {
          const neighbor = key + offset + dx
          if (!used.has(neighbor)) used.set(neighbor, [])
          used.get(neighbor)!.push(l)
        }
      ctx.save()
      ctx.translate(l.x, l.y)
      ctx.rotate(l.angle)
      ctx.font = l.park ? "700 13px Archivo, Arial" : "600 11px Archivo, Arial"
      ctx.strokeStyle = l.park ? "#dbead2" : "#ffffffeb"
      ctx.lineWidth = 3
      ctx.fillStyle = l.park ? "#245b37" : "#565653"
      ctx.strokeText(l.name, 0, 0)
      ctx.fillText(l.name, 0, 0)
      ctx.restore()
    }
    notice.hidden = true
    prepareZoomOut()
  }
  function drawOutlines(ctx: CanvasRenderingContext2D, keys: string[], scale: number) {
    ctx.strokeStyle = heatmap() ? heatmapRoads.color : "#fff"
    ctx.save()
    if (heatmap()) ctx.globalAlpha = heatmapRoads.sideStreetOpacity
    ctx.lineWidth = Math.max(1.5 / scale, 3)
    for (const key of keys) {
      const path = streetOutline(key)
      if (path) ctx.stroke(path)
    }
    ctx.restore()
  }
  map.on("move moveend", pan)
  map.on("smoothzoomstart", () => {
    zooming = true
    clearTimeout(settle)
  })
  map.on("smoothzoomend", () => {
    zooming = false
    moving = false
    if (needsDetail) schedule()
  })
  map.on("buildingchange heatmapchange footprintchange resize", schedule)
  map.on("viewreset", () => {
    if (!scaled && painted && paintedZoom === map.getZoom()) {
      const offset = painted.subtract(map.project(map.getCenter()))
      L.DomUtil.setPosition(
        preview.isConnected ? preview : detail,
        map.containerPointToLayerPoint(offset.subtract([paintedMargin, paintedMargin])),
      )
    }
  })
  // Old self-hosted maps can still run without the optional overview asset.
  void geometry<Record<string, number[]>>("street-overview")
    .then((data) => {
      overview = data
      overviewReady = !Array.isArray(data) && Object.keys(data).length > 0
      prepareZoomOut()
      if (loading.size) schedule()
    })
    .catch(() => {})
  await render()
}
