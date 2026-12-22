import * as L from "leaflet"

type Coord = [number, number]
type Feature = [
  id: number,
  kind: "park" | "road" | "building",
  name: string,
  width: number,
  shape: Coord[][],
  footprintId?: string,
]
const cache = new Map<string, Promise<Feature[]>>()
async function geometry<T>(name: string): Promise<T> {
  const response = await fetch(`/nyc/${name}.bin`)
  if (!response.ok || !response.body) throw new Error("NYC geometry unavailable")
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json()
}
async function index(name: string) {
  const response = await fetch(`/nyc/${name}.json`)
  return new Set<string>(response.ok ? await response.json() : [])
}

/** Only fetch the self-hosted NYC geometry blocks that intersect the map viewport. */
export async function drawBasemap(
  map: L.Map,
  notice: HTMLElement,
  selectBuilding: (bin: string, at: L.LatLng) => void,
) {
  const surface = L.DomUtil.create("canvas", "city", map.getPane("tilePane"))
  const [land, streets, buildings] = await Promise.all([
    geometry<Coord[][][]>("land"),
    index("streets"),
    index("buildings"),
  ])
  if (!streets.size) throw new Error("Missing street index")
  let revision = 0
  let selected = ""
  let hitTest: (at: L.LatLng) => string | undefined = () => undefined
  map.on("click", (e) => {
    const bin = hitTest(e.latlng)
    if (bin) selectBuilding(bin, e.latlng)
  })
  map.on("buildingchange", (e) => {
    selected = (e as L.LeafletEvent & { bin: string }).bin
    void render().catch(() => {
      notice.hidden = false
    })
  })
  async function render() {
    const current = ++revision
    const bounds = map.getBounds().pad(0.15)
    const zoom = map.getZoom()
    const pending: Promise<Feature[]>[] = []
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
          if (!cache.has(file)) cache.set(file, geometry<Feature[]>(file))
          pending.push(cache.get(file)!)
        }
      }
    }
    const tiles = await Promise.all(pending)
    if (current !== revision) return
    while (cache.size > 48) cache.delete(cache.keys().next().value!)
    const features = new Map<number, Feature>()
    for (const tile of tiles) for (const feature of tile) features.set(feature[0], feature)
    const width = map.getSize().x,
      height = map.getSize().y
    const dpr = Math.min(devicePixelRatio, 2)
    const margin = 120
    surface.width = (width + margin * 2) * dpr
    surface.height = (height + margin * 2) * dpr
    surface.style.width = `${width + margin * 2}px`
    surface.style.height = `${height + margin * 2}px`
    L.DomUtil.setPosition(surface, map.containerPointToLayerPoint([-margin, -margin]))
    const ctx = surface.getContext("2d")!
    ctx.scale(dpr, dpr)
    ctx.fillStyle = "#a5d5ee"
    ctx.fillRect(0, 0, width + margin * 2, height + margin * 2)
    ctx.translate(margin, margin)
    const origin = map.project(map.getCenter(), zoom).subtract(map.getSize().divideBy(2))
    const project = ([lng, lat]: Coord) => map.project([lat, lng], zoom).subtract(origin)
    function trace(shape: Coord[][]) {
      for (const line of shape) {
        for (const [i, p] of line.entries()) {
          const { x, y } = project(p)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
      }
    }
    ctx.fillStyle = "#f1f0ea"
    for (const shape of land) {
      ctx.beginPath()
      trace(shape)
      ctx.fill("evenodd")
    }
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
      return paths.find(({ path }) =>
        ctx.isPointInPath(path, (p.x + margin) * dpr, (p.y + margin) * dpr, "evenodd"),
      )?.bin
    }
    for (const [, kind, name, , shape] of features.values()) {
      if (kind === "road") continue
      if (kind === "building" && name) {
        const path = new Path2D()
        for (const ring of shape) {
          for (const [i, coord] of ring.entries()) {
            const { x, y } = project(coord)
            if (i === 0) path.moveTo(x, y)
            else path.lineTo(x, y)
          }
          path.closePath()
        }
        paths.push({ path, bin: name })
        ctx.fillStyle = name === selected ? "#ffcf16" : "#dfdfda"
        ctx.fill(path, "evenodd")
        if (name === selected) {
          ctx.strokeStyle = "#111"
          ctx.lineWidth = 2
          ctx.stroke(path)
        }
        continue
      }
      ctx.fillStyle = kind === "park" ? "#bddfb4" : "#dfdfda"
      ctx.beginPath()
      trace(shape)
      ctx.fill("evenodd")
      if (kind === "park" && name) {
        const box = L.bounds(shape[0]!.map(project))
        if (box.getSize().x > 80 && box.getSize().y > 40)
          labels.push({ name, ...box.getCenter(), angle: 0, priority: 200, park: true })
      }
    }
    const scale = Math.pow(2, zoom - 16)
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    for (const edge of [true, false]) {
      ctx.strokeStyle = edge ? "#d2d2cd" : "#fff"
      for (const [, kind, name, w, shape] of features.values()) {
        if (kind !== "road") continue
        const line = shape[0]!
        ctx.lineWidth = Math.max(1.3, Math.min(w * 0.21, 18) * scale) + (edge ? 1.4 : 0)
        ctx.beginPath()
        trace(shape)
        ctx.stroke()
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
    const used: typeof labels = []
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    for (const l of labels.sort((a, b) => b.priority - a.priority)) {
      if (l.x < 0 || l.y < 0 || l.x > width || l.y > height || !Number.isFinite(l.angle)) continue
      if (
        used.some(
          (p) =>
            Math.hypot(p.x - l.x, p.y - l.y) <
            (p.name === l.name ? 240 : Math.max(53, (l.name.length + p.name.length) * 2.8)),
        )
      )
        continue
      used.push(l)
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
  }
  map.on(
    "moveend resize",
    () =>
      void render().catch(() => {
        notice.hidden = false
      }),
  )
  await render()
}
