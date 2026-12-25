import {
  mapLayers,
  cellsPerDegree,
  tilesPerDegree,
  type LayerPoint,
  type LayerCell,
  type MapLayer,
  type LayerInventory,
} from "../src/map-layers"
import type { InvestigationMap, MapView } from "./investigation-map"
import { cityHeatmap, heatmapLand } from "./city-heatmap"

const inventories = new Set<MapLayer>(["transit", "recreation", "amenities", "parking"])
const root = "/nyc/layers"
const el = (id: string) => document.getElementById(id)!
const sections: [string, MapLayer[]][] = [
  [
    "Neighborhood conditions",
    ["noise", "sanitation", "street_conditions", "illegal_parking", "rodents", "incidents"],
  ],
  ["Getting around", ["transit", "parking", "roadwork"]],
  ["Daily life", ["recreation", "amenities", "construction"]],
  ["Housing", ["complaints", "violations"]],
]
function text(tag: string, value: string) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}

/** Ignore malformed map fragments instead of moving the camera outside NYC. */
export function parseMapView(value: string | null): MapView | undefined {
  const [latitude = NaN, longitude = NaN, zoom = NaN] = value?.split(",").map(Number) ?? []
  if (
    latitude >= 40.44 &&
    latitude <= 40.96 &&
    longitude >= -74.3 &&
    longitude <= -73.66 &&
    zoom >= 12 &&
    zoom <= 19
  )
    return { latitude, longitude, zoom }
}
export function mapCoordinates(view: MapView) {
  return `${view.latitude.toFixed(5)},${view.longitude.toFixed(5)},${view.zoom.toFixed(2)}`
}
/** One active color scale. Other selections stay in the switcher and shared map link. */
export function setupCityLayers(
  map: InvestigationMap,
  dates: HTMLSelectElement,
  changed: () => void,
) {
  const legend = el("heat-legend")
  const switcher = el("heat-layer") as HTMLSelectElement
  const selected = new Set<MapLayer>()
  const controls = new Map<MapLayer, HTMLButtonElement>()
  const picker = el("layer-picker")
  const toggle = el("open-picker")
  const intro = el("map-intro")
  intro.hidden = !!location.hash
  el("dismiss-intro").onclick = () => {
    intro.hidden = true
    toggle.focus()
  }
  const status = el("layer-status")
  const cache = new Map<string, (LayerPoint | LayerCell)[]>()
  let index: LayerInventory | undefined
  let controller: AbortController | undefined
  let timer: number | undefined
  switcher.onchange = () => {
    const id = switcher.value as MapLayer
    if (selected.delete(id)) selected.add(id)
    refresh()
  }
  function show(open: boolean) {
    if (open) intro.hidden = true
    picker.hidden = !open
    toggle.setAttribute("aria-expanded", String(open))
  }
  toggle.onclick = () => show(!!picker.hidden)
  el("close-picker").onclick = () => {
    show(false)
    toggle.focus()
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !picker.hidden) {
      show(false)
      toggle.focus()
    }
  })
  document.addEventListener("pointerdown", (e) => {
    if (e.target instanceof Node && !el("map-tools").contains(e.target)) show(false)
  })
  el("clear-layers").onclick = () => {
    selected.clear()
    refresh()
  }
  el("copy-map").onclick = async () => {
    const url = location.href
    try {
      await navigator.clipboard.writeText(url)
      el("copy-map").textContent = "Copied"
    } catch {
      window.prompt("Copy this map link", url)
    }
  }
  for (const [name, ids] of sections) {
    const options = document.createElement("div")
    options.className = "city-layer-grid"
    for (const id of ids) {
      const [label, color, letter] = mapLayers[id]
      const option = document.createElement("button")
      option.style.setProperty("--route", color)
      const preview = text("span", letter)
      preview.setAttribute("aria-hidden", "true")
      option.append(preview, label)
      option.onclick = () => {
        if (selected.has(id)) selected.delete(id)
        else selected.add(id)
        refresh()
      }
      controls.set(id, option)
      options.append(option)
    }
    el("city-options").append(text("h3", name), options)
  }
  async function read<T extends LayerCell | LayerPoint>(path: string, signal: AbortSignal) {
    const previous = cache.get(path)
    if (previous) return previous as T[]
    const response = await fetch(`${root}/${path}.bin`, { signal })
    if (!response.ok || !response.body) throw new Error("Map layer tile unavailable")
    const rows: T[] = await new Response(
      response.body.pipeThrough(new DecompressionStream("gzip")),
    ).json()
    if (cache.size >= 24) cache.delete(cache.keys().next().value!)
    cache.set(path, rows)
    return rows
  }
  async function draw(signal: AbortSignal) {
    if (!index) {
      const response = await fetch(`${root}/index.json`, { signal })
      if (!response.ok) throw new Error("Map layer inventory unavailable")
      index = (await response.json()) as LayerInventory
    }
    signal.throwIfAborted()
    const id = [...selected].at(-1)!
    const [label, color] = mapLayers[id]
    const inventory = index[id]
    const start = dates.value
    const fixed = inventories.has(id)
    if (id === "incidents" && start > "2026-09-30") {
      status.textContent = "No NYPD coverage for these dates. Latest data: Sep 2026."
      return
    }
    const [rows, land] = await Promise.all([
      read<LayerCell>(`${id}/overview`, signal),
      heatmapLand(signal),
    ])
    signal.throwIfAborted()
    const surface = cityHeatmap(rows, fixed ? 0 : Number(start.slice(5, 7)) % 12, color, land)
    map.heatmap(surface, (at) => {
      const result = surface.inspect(at)
      if (!result) return
      const { score, cells } = result
      const box = document.createElement("div")
      box.className = "city-popup"
      const heading = text("b", `${label} · ${score ? `${score} / 100` : "Unranked"}`)
      heading.style.color = color
      box.append(heading)
      if (!score) {
        box.append(text("p", "No nearby records in this layer for the selected period."))
        return box
      }
      const count = cells.reduce((n, c) => n + c.count, 0)
      box.append(
        text(
          "p",
          "NYC percentile by record density. Nearby records carry more weight. Only areas with data are ranked.",
        ),
        text("p", inventory.note),
      )
      const more = document.createElement("button")
      more.textContent = `View ${count.toLocaleString("en-US")} contributing ${count === 1 ? "record" : "records"} →`
      box.append(more)
      more.onclick = async () => {
        more.disabled = true
        more.textContent = "Loading records…"
        try {
          const keys = new Set(cells.map((c) => `${c.row}_${c.col}`))
          const step = cellsPerDegree / tilesPerDegree
          const tiles = new Set(
            cells.map((c) => `${Math.floor(c.row / step)}_${Math.floor(c.col / step)}`),
          )
          const pages = await Promise.all(
            [...tiles].map((tile) => read<LayerPoint>(`${id}/${tile}`, signal)),
          )
          const records = pages
            .flat()
            .filter(
              ([lat, lon, date]) =>
                (fixed || date >= start) &&
                keys.has(`${Math.floor(lat * cellsPerDegree)}_${Math.floor(lon * cellsPerDegree)}`),
            )
          if (records.length !== count) throw new Error("Heatmap detail count mismatch")
          records.sort((a, b) => b[2].localeCompare(a[2]))
          more.before(
            text(
              "p",
              `${count.toLocaleString("en-US")} records in grid cells centered within about 500 m.`,
            ),
          )
          more.disabled = false
          more.textContent = "Show more"
          let offset = 0
          const append = () => {
            for (const [, , date, title, source] of records.slice(offset, offset + 5)) {
              const entry = text("div", title)
              entry.append(text("p", [date.slice(0, 10), source].filter(Boolean).join(" · ")))
              more.before(entry)
            }
            offset += 5
            if (offset >= count) more.remove()
          }
          more.onclick = append
          append()
        } catch {
          more.disabled = false
          more.textContent = "Records unavailable. Retry"
        }
      }
      return box
    })
    status.textContent = ""
    el("heat-note").textContent = fixed
      ? "Inventory · Dates don’t apply"
      : id === "incidents"
        ? "NYPD through Sep 2026"
        : "NYC record density"
    legend.style.setProperty("--heat", color)
    legend.hidden = false
  }
  function schedule() {
    clearTimeout(timer)
    controller?.abort()
    if (!selected.size) return
    const { signal } = (controller = new AbortController())
    timer = window.setTimeout(() => {
      status.textContent = "Loading layers…"
      void draw(signal).catch(() => {
        if (!signal.aborted) {
          map.heatmap()
          status.textContent = "Layers unavailable. Try again."
        }
      })
    }, 120)
  }
  function refresh() {
    map.heatmap()
    legend.hidden = true
    switcher.replaceChildren(...[...selected].map((id) => new Option(mapLayers[id][0], id)))
    switcher.selectedIndex = selected.size - 1
    switcher.disabled = selected.size <= 1
    for (const [id, option] of controls)
      option.setAttribute("aria-pressed", String(selected.has(id)))
    el("layer-credit").hidden = !selected.has("amenities")
    el("layer-count").textContent = selected.size ? String(selected.size) : ""
    status.textContent = ""
    schedule()
    changed()
  }
  map.onMove(changed)
  return {
    selected,
    refresh,
    restore(value: string | null) {
      selected.clear()
      for (const id of value?.split(",") ?? [])
        if (Object.hasOwn(mapLayers, id)) selected.add(id as MapLayer)
      show(false)
      refresh()
    },
    async sources(target: HTMLElement) {
      const data: LayerInventory = index ?? (await (await fetch(`${root}/index.json`)).json())
      for (const id of controls.keys()) {
        target.append(
          text("h3", mapLayers[id][0]),
          text("p", data[id].note),
          text("p", `Snapshot ${data[id].snapshot}`),
        )
        if (id === "amenities") {
          const link = document.createElement("a")
          link.href = `/v1/amenities/${data[id].snapshot}.ndjson`
          link.textContent = "Download OpenStreetMap data via Geofabrik · ODbL 1.0"
          target.append(link)
        }
      }
    },
  }
}
