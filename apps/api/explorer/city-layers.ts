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
import { blendHeatmaps, cityHeatmap, heatmapLand, type CityHeatmap } from "./city-heatmap"
import { isFootprintLayer, setupFootprintLayer } from "./hpd-footprint-layer"
import { marketPicker, zipMarketLayer } from "./zillow-market-layer"
import { streetEasyRentLayer } from "./streeteasy-rent-layer"
import { rentBedrooms } from "../src/streeteasy-rent"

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
/** Preserve selection order separately for the heatmap axes and the HPD footprint fill. */
export function setupCityLayers(
  map: InvestigationMap,
  dates: HTMLSelectElement,
  changed: () => void,
) {
  const legend = el("heat-legend")
  const switcher = el("heat-layer") as HTMLSelectElement
  const second = el("heat-second") as HTMLSelectElement
  const pair = el("heat-pair")
  const selected = new Set<MapLayer>()
  const market = marketPicker(refresh)
  const bedrooms = el("rent-bedrooms") as HTMLSelectElement
  const rents = document.createElement("optgroup")
  rents.label = "StreetEasy · Neighborhood"
  for (const [key, label] of Object.entries(rentBedrooms)) {
    bedrooms.add(new Option(label, key))
    rents.append(new Option(`Rent · ${label}`, key))
  }
  market.insertBefore(rents, market.querySelector("optgroup"))
  bedrooms.onchange = () => {
    market.value = bedrooms.value
    refresh()
  }
  const marketLegend = el("market-legend")
  const heatIds = () => [...selected].filter((id) => !isFootprintLayer(id))
  const updateHousing = setupFootprintLayer(map, dates, selected, refresh)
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
  function switchAxis(control: HTMLSelectElement, offset: number) {
    const ids = [...selected]
    const from = ids.indexOf(control.value as MapLayer),
      to = ids.indexOf(heatIds().at(-offset)!)
    if (from < 0 || from === to) return
    ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]
    selected.clear()
    for (const id of ids) selected.add(id)
    refresh()
  }
  switcher.onchange = () => switchAxis(switcher, 2)
  second.onchange = () => switchAxis(second, 1)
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
    market.value = ""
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
        if (!isFootprintLayer(id) && !selected.has(id)) market.value = ""
        if (selected.has(id)) selected.delete(id)
        else selected.add(id)
        refresh()
      }
      controls.set(id, option)
      options.append(option)
    }
    el("city-options").append(text("h3", name), options)
  }
  el("city-options").append(
    text("h3", "Housing market"),
    market,
    text("p", "November 2026 · Market shading pauses other heatmaps. Turn it off to restore them."),
  )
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
    if (market.value) {
      const neighborhood = Object.hasOwn(rentBedrooms, market.value)
      const layer = neighborhood
        ? await streetEasyRentLayer(market.value, signal)
        : await zipMarketLayer(market.value)
      signal.throwIfAborted()
      map.heatmap(layer.surface, layer.inspect)
      marketLegend.querySelector("b")!.textContent = layer.label
      el("market-scale").replaceChildren(...layer.scale.map((label) => text("span", label)))
      bedrooms.hidden = !neighborhood
      if (neighborhood) bedrooms.value = market.value
      el("market-date").textContent = `${neighborhood ? "StreetEasy" : "Zillow"} · ${layer.month}`
      el("market-note").textContent = neighborhood
        ? "Estimated blend at borders. Blank: no data."
        : "Approx. Census areas · Tap for values"
      marketLegend.hidden = false
      status.textContent = ""
      return
    }
    if (!index) {
      const response = await fetch(`${root}/index.json`, { signal })
      if (!response.ok) throw new Error("Map layer inventory unavailable")
      index = (await response.json()) as LayerInventory
    }
    signal.throwIfAborted()
    const ids = heatIds().slice(-2)
    const start = dates.value
    if (ids.includes("incidents") && start > "2026-09-30") {
      status.textContent = "No NYPD coverage for these dates. Latest data: Sep 2026."
      return
    }
    const [rows, land] = await Promise.all([
      Promise.all(ids.map((id) => read<LayerCell>(`${id}/overview`, signal))),
      heatmapLand(signal),
    ])
    signal.throwIfAborted()
    const surfaces = ids.map((id, i) =>
      cityHeatmap(
        rows[i]!,
        inventories.has(id) ? 0 : Number(start.slice(5, 7)) % 12,
        mapLayers[id][1],
        land,
      ),
    )
    const surface = surfaces[0]!
    if (surfaces[1]) blendHeatmaps(surface, surfaces[1], pair.querySelector("canvas")!)
    const catalog = index
    function evidence(id: MapLayer, surface: CityHeatmap, at: Position, axis: number) {
      const [label, color] = mapLayers[id]
      const fixed = inventories.has(id)
      const inventory = catalog[id]
      const result = surface.inspect(at)
      if (!result) return
      const { score, cells } = result
      const box = document.createElement("div")
      if (ids.length === 1) box.className = "city-popup"
      const heading = text("b", `${label} · ${score ? `${score} / 100` : "Unranked"}`)
      heading.style.color = ids.length === 1 ? color : axis === 0 ? "#743299" : "#006353"
      box.append(heading)
      if (!score) {
        box.append(text("p", "No nearby records in this layer for the selected period."))
        return box
      }
      const count = cells.reduce((n, c) => n + c.count, 0)
      if (ids.length === 1)
        box.append(
          text(
            "p",
            "NYC percentile by record density. Nearby records carry more weight. Only areas with data are ranked.",
          ),
        )
      box.append(text("p", inventory.note))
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
    }
    map.heatmap(surface, (at) => {
      const first = evidence(ids[0]!, surface, at, 0)
      if (!first || !surfaces[1]) return first
      const other = evidence(ids[1]!, surfaces[1], at, 1)!
      const box = document.createElement("div")
      box.className = "city-popup"
      box.append(
        first.querySelector("b")!,
        other.querySelector("b")!,
        text("p", "NYC record density ranks · Each layer is ranked separately."),
      )
      for (const [i, body] of [first, other].entries()) {
        const details = document.createElement("details")
        details.append(text("summary", `${mapLayers[ids[i]!][0]} records`), body)
        box.append(details)
      }
      return box
    })
    status.textContent = ""
    const notes = []
    if (ids.some((id) => inventories.has(id))) notes.push("Inventories ignore dates")
    if (ids.includes("incidents")) notes.push("NYPD through Sep 2026")
    el("heat-note").textContent =
      notes.join(" · ") || (ids.length === 1 ? "NYC record density" : "Tap for both ranks")
    legend.style.setProperty("--heat", mapLayers[ids[0]!][1])
    legend.hidden = false
  }
  function schedule() {
    clearTimeout(timer)
    controller?.abort()
    if (!heatIds().length && !market.value) return
    const { signal } = (controller = new AbortController())
    timer = window.setTimeout(
      () => {
        status.textContent = "Loading layers…"
        void draw(signal).catch(() => {
          if (!signal.aborted) {
            map.heatmap()
            status.textContent = "Layers unavailable. Try again."
          }
        })
      },
      market.value ? 0 : 120,
    )
  }
  function refresh() {
    updateHousing()
    const ids = heatIds()
    pair.hidden = ids.length < 2
    for (const control of [switcher, second]) {
      const arrow = pair.hidden ? "" : control === second ? "↑ " : "→ "
      control.replaceChildren(...ids.map((id) => new Option(arrow + mapLayers[id][0], id)))
      control.selectedIndex = ids.length - (control === second || pair.hidden ? 1 : 2)
      control.disabled = ids.length <= 2
    }
    for (const [id, option] of controls)
      option.setAttribute("aria-pressed", String(selected.has(id)))
    el("layer-credit").hidden = !selected.has("amenities")
    const count = selected.size + Number(!!market.value)
    el("layer-count").textContent = count ? String(count) : ""
    const heatKey = market.value || `${dates.value}:${ids.join(",")}`
    if (legend.dataset.selection !== heatKey) {
      legend.dataset.selection = heatKey
      map.heatmap()
      legend.hidden = true
      marketLegend.hidden = true
      status.textContent = ""
      schedule()
    }
    changed()
  }
  map.onMove(changed)
  return {
    selected,
    market,
    refresh,
    restore(value: string | null, measure: string | null) {
      market.value = measure ?? ""
      if (!market.value) market.value = ""
      selected.clear()
      for (const id of value?.split(",") ?? [])
        if (Object.hasOwn(mapLayers, id)) selected.add(id as MapLayer)
      show(false)
      refresh()
    },
    async sources(target: HTMLElement) {
      const data: LayerInventory = index ?? (await (await fetch(`${root}/index.json`)).json())
      for (const id of controls.keys()) {
        if (isFootprintLayer(id)) continue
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
      target.append(text("h3", "HPD complaints and violations"))
      const response = await fetch("/nyc/hpd-footprints/manifest.json")
      if (!response.ok) {
        target.append(text("p", "Building counts unavailable."))
        return
      }
      const release = (await response.json()) as {
        snapshot: string
        geometry: string
        covered: number
        ambiguous: number
        unmapped: number
      }
      target.append(
        text(
          "p",
          `Distinct filings on ${release.covered.toLocaleString("en-US")} matched buildings. Excluded register entries: ${release.ambiguous} ambiguous, ${release.unmapped} without a usable footprint. Counts are not adjusted for building size. Complaints are reports. Open status reflects extraction time.`,
        ),
        text("p", `HPD snapshot ${release.snapshot}`),
        text("p", `Footprints ${release.geometry}`),
      )
    },
  }
}
