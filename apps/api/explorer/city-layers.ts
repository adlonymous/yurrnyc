import {
  mapLayers,
  cellsPerDegree,
  tilesPerDegree,
  type LayerPoint,
  type LayerCell,
  type MapLayer,
  type LayerInventory,
} from "../src/map-layers"
import type { InvestigationMap, MapView, Position } from "./investigation-map"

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
type Group = { at: Position; counts: Map<MapLayer, number>; records: Map<MapLayer, LayerPoint[]> }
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
function popup(group: Group, index: LayerInventory, map: InvestigationMap, detail: boolean) {
  const box = document.createElement("div")
  box.className = "city-popup"
  for (const [id, count] of group.counts) {
    const [title, color] = mapLayers[id]
    const heading = text("b", `${title} · ${count.toLocaleString("en-US")}`)
    heading.style.color = color
    box.append(heading)
    const rows = group.records.get(id)
    if (rows) {
      rows.sort((a, b) => b[2].localeCompare(a[2]))
      const more = document.createElement("button")
      more.textContent = "Show more"
      let start = 0
      const next = () => {
        more.remove()
        for (const [, , date, title, source] of rows.slice(start, start + 5)) {
          const entry = text("div", title)
          entry.append(text("p", [date.slice(0, 10), source].filter(Boolean).join(" · ")))
          box.append(entry)
        }
        start += 5
        if (start < rows.length) box.append(more)
      }
      more.onclick = next
      next()
    }
    box.append(text("p", index[id].note))
  }
  if (!detail) {
    const zoom = document.createElement("button")
    zoom.textContent = "Zoom in to see individual records"
    zoom.onclick = () => map.move({ ...group.at, zoom: 17 })
    box.append(zoom)
  }
  return box
}

/** Load only selected layers. Coarse monthly cells give way to source records at street zoom. */
export function setupCityLayers(
  map: InvestigationMap,
  dates: HTMLSelectElement,
  changed: () => void,
) {
  const markers = map.group("city")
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
    const inventory = index
    const view = map.view()
    // Leaflet zoom is based on 256px tiles; MapLibre uses 512px.
    const zoom = view.zoom + (document.querySelector(".maplibregl-canvas") ? 1 : 0)
    const detail = zoom >= 16
    const step = zoom < 13 ? 4 : zoom < 14 ? 2 : 1
    const month = Number(dates.value.slice(5, 7)) % 12
    const groups = new Map<string, Group>()
    function add(id: MapLayer, latitude: number, longitude: number, n: number, row?: LayerPoint) {
      if (
        !n ||
        latitude < view.south ||
        latitude > view.north ||
        longitude < view.west ||
        longitude > view.east
      )
        return
      const key = `${latitude}:${longitude}`
      let group = groups.get(key)
      if (!group) {
        group = { at: { latitude, longitude }, counts: new Map(), records: new Map() }
        groups.set(key, group)
      }
      group.counts.set(id, (group.counts.get(id) ?? 0) + n)
      if (row) {
        if (!group.records.has(id)) group.records.set(id, [])
        group.records.get(id)!.push(row)
      }
    }
    const tasks: (() => Promise<void>)[] = []
    for (const id of selected) {
      if (!detail) {
        tasks.push(async () => {
          const cells = await read<LayerCell>(`${id}/overview`, signal)
          for (const cell of cells) {
            let n = 0
            for (let i = 2 + (inventories.has(id) ? 0 : month); i < cell.length; i++) n += cell[i]!
            add(
              id,
              ((Math.floor(cell[0] / step) + 0.5) * step) / cellsPerDegree,
              ((Math.floor(cell[1] / step) + 0.5) * step) / cellsPerDegree,
              n,
            )
          }
        })
      } else {
        for (const tile of inventory[id].tiles) {
          const [y, x] = tile.split("_").map(Number)
          if (
            y! < Math.floor(view.south * tilesPerDegree) ||
            y! > Math.floor(view.north * tilesPerDegree) ||
            x! < Math.floor(view.west * tilesPerDegree) ||
            x! > Math.floor(view.east * tilesPerDegree)
          )
            continue
          tasks.push(async () => {
            for (const row of await read<LayerPoint>(`${id}/${tile}`, signal))
              if (!row[2] || row[2] >= dates.value) add(id, row[0], row[1], 1, row)
          })
        }
      }
    }
    const queue = tasks.values()
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const task of queue) {
          signal.throwIfAborted()
          await task()
        }
      }),
    )
    if (signal.aborted) return
    markers.clear()
    for (const group of groups.values()) {
      const ranked = [...group.counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
      const total = ranked.reduce((s, [, n]) => s + n, 0)
      markers.add({
        at: group.at,
        color: mapLayers[ranked[0]![0]][1],
        weight: 1.2,
        radius: detail
          ? Math.min(12, 4 + Math.log2(total))
          : Math.min(11, 2 + Math.log2(total) * 0.9),
        popup: () => popup(group, inventory, map, detail),
      })
    }
    status.textContent = groups.size
      ? detail
        ? "Select a dot for records"
        : "Larger dots show more records"
      : "No records in view"
    if (groups.size && selected.size > 1)
      status.textContent += " · Color shows the most common layer"
    if (selected.has("incidents") && dates.value >= "2026-09-01")
      status.textContent += " · NYPD through Sep 2026"
    if ([...selected].some((id) => inventories.has(id)))
      status.textContent += " · Inventories ignore dates"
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
          markers.clear()
          status.textContent = "Layers unavailable. Try again."
        }
      })
    }, 120)
  }
  function refresh() {
    markers.clear()
    for (const [id, option] of controls)
      option.setAttribute("aria-pressed", String(selected.has(id)))
    el("layer-credit").hidden = !selected.has("amenities")
    el("layer-count").textContent = selected.size ? String(selected.size) : ""
    status.textContent = ""
    schedule()
    changed()
  }
  map.onMove(() => {
    schedule()
    changed()
  })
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
