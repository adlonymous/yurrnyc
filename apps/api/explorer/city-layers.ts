import { ChevronDown, createElement, Info } from "lucide"
import {
  mapLayers,
  facilityLayers,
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
import { setupMarketControls } from "./market-controls"
import { streetEasyRentLayer } from "./streeteasy-rent-layer"
import { rentBedrooms } from "../src/streeteasy-rent"
import { isTransport, setupTransport, transportCatalog } from "./transport"
import { mapLayerPolicy } from "../src/map-layer-policy"
import { setupActivitySites } from "./activity-sites"
import { setupServiceLocations, serviceSources } from "./service-locations"
import { serviceLayers } from "../src/service-locations"
import { setupRodentLots } from "./rodent-lots"
import { isMobility, mobilityDataset, mobilityFile, setupMobility } from "./mobility"
import { historyMonths, marketMetrics, streetMetric, saleTypes } from "../src/streeteasy-history"

const inventories = new Set<MapLayer>(["recreation"])
const root = "/nyc/layers"
const el = (id: string) => document.getElementById(id)!
const parkLayers: MapLayer[] = ["recreation", ...(Object.keys(facilityLayers) as MapLayer[])]
const sections: [string, MapLayer[]][] = [
  [
    "Neighborhood conditions",
    ["noise", "sanitation", "rodents", "incidents", "illegal_parking", "street_conditions"],
  ],
  ["Transit", ["transit", "bus", "bikeLanes", "parking"]],
  ["Recreation", ["recreation"]],
  ["Building conditions", ["complaints", "violations"]],
  ["Emergency services", ["firehouses", "precincts"]],
  ["Healthcare", ["hospitals", "clinics"]],
]
const overlayLabels: Partial<Record<MapLayer, string>> = {
  recreation: "Parks & facilities",
  transit: "Subway",
  bus: "Bus",
  bikeLanes: "Bike",
  parking: "Parking",
  street_conditions: "Streets & construction",
}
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
  const market = marketPicker(() => {
    stopPlayback()
    syncCut(bedrooms.value)
    refresh()
  })
  const bedrooms = el("rent-bedrooms") as HTMLSelectElement
  const timeline = el("market-timeline")
  const historyPanel = el("market-history") as HTMLDetailsElement
  historyPanel.ontoggle = () => {
    if (!historyPanel.open) stopPlayback()
  }
  const month = el("market-month") as HTMLInputElement
  const marketControls = setupMarketControls(market, bedrooms, month)
  const slider = el("market-slider") as HTMLInputElement
  const play = el("market-play")
  let playing = false,
    advance: number | undefined
  month.min = historyMonths[0]!
  month.max = historyMonths.at(-1)!
  month.value = month.max
  slider.max = String(historyMonths.length - 1)
  function stopPlayback() {
    playing = false
    clearTimeout(advance)
    play.textContent = "Play"
  }
  function syncCut(cut?: string | null) {
    const metric = streetMetric(market.value)
    const sale = metric && marketMetrics[metric][1] === "sale"
    bedrooms.setAttribute("aria-label", sale ? "Property type" : "Apartment size")
    const choices = sale
      ? saleTypes.map((label, i) => new Option(label, String(i)))
      : Object.entries(rentBedrooms).map(([key, label]) => new Option(label, key))
    bedrooms.replaceChildren(...choices)
    const value = metric === "medianAskingRent" ? market.value : cut
    if (value && choices.some((o) => o.value === value)) bedrooms.value = value
  }
  function setMonth(value: string) {
    const metric = streetMetric(market.value)
    const start = metric === "rentGrowth" || metric === "inventoryGrowth" ? 12 : 0
    slider.min = String(start)
    month.min = historyMonths[start]!
    const i = historyMonths.indexOf(value)
    month.value = i < 0 ? month.max : historyMonths[Math.max(i, start)]!
    slider.value = String(historyMonths.indexOf(month.value))
    slider.setAttribute("aria-valuetext", month.value)
  }
  function step() {
    month.value = historyMonths[Number(slider.value) + 1] ?? month.min
    refresh()
  }
  play.onclick = () => {
    if (playing) return stopPlayback()
    playing = true
    play.textContent = "Pause"
    step()
  }
  slider.oninput = () => {
    stopPlayback()
    month.value = historyMonths[Number(slider.value)]!
    refresh()
  }
  month.onchange = () => {
    stopPlayback()
    refresh()
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPlayback()
  })
  bedrooms.onchange = () => {
    stopPlayback()
    if (streetMetric(market.value) === "medianAskingRent") market.value = bedrooms.value
    refresh()
  }
  const marketLegend = el("market-legend")
  const components = new Set<MapLayer>()
  const focusedBusRoutes = new Set<string>()
  // Draw metered curbs beneath the shorter sign marks in the vector evidence source.
  const updateMobility = setupMobility(map, components, focusedBusRoutes)
  const updateTransport = setupTransport(map, components, focusedBusRoutes)
  map.onBusFocus((services) => {
    focusedBusRoutes.clear()
    for (const service of services) focusedBusRoutes.add(service)
    void updateTransport()
    void updateMobility()
  })
  const crime = document.createElement("select")
  crime.add(new Option("All reported offenses", ""))
  let offense = ""
  type Offenses = { snapshot: string; offenses: Record<string, string> }
  const crimeCatalog = () => mobilityFile<Offenses>("offenses.json")
  function loadOffenses() {
    void crimeCatalog()
      .then(({ offenses }) => {
        if (crime.length === 1)
          for (const name of Object.keys(offenses)) crime.add(new Option(name, name))
        crime.value = offense
        crime.disabled = false
      })
      .catch(() => {
        crime.disabled = true
      })
  }
  crime.onchange = () => {
    offense = crime.value
    selected.delete("incidents")
    selected.add("incidents")
    market.value = ""
    refresh()
  }
  const offenseField = text("label", "Offense category")
  offenseField.className = "overlay-filter"
  offenseField.id = "offense-filter"
  offenseField.append(crime)
  const parkOptions = document.createElement("details")
  parkOptions.id = "park-options"
  const facilitySummary = document.createElement("summary")
  const facilitySelection = document.createElement("span")
  facilitySummary.append(facilitySelection, createElement(ChevronDown, { width: 16, height: 16 }))
  parkOptions.append(facilitySummary)
  const parksActive = () => parkLayers.some((id) => selected.has(id))
  const facilityInputs = new Map<MapLayer, HTMLInputElement>()
  const facilityList = document.createElement("div")
  parkOptions.append(facilityList)
  for (const id of parkLayers) {
    const input = document.createElement("input")
    input.type = "checkbox"
    input.onchange = () => {
      if (id === "recreation") {
        for (const layer of parkLayers) selected.delete(layer)
      } else {
        selected.delete("recreation")
        if (input.checked) selected.add(id)
        else selected.delete(id)
      }
      if (!parksActive()) selected.add("recreation")
      refresh()
    }
    facilityInputs.set(id, input)
    const row = document.createElement("label")
    row.append(input, mapLayers[id][0])
    facilityList.append(row)
  }
  // Legacy shared amenity links retain their original presentation.
  const usesHeat = (id: MapLayer) => mapLayerPolicy[id].geometry === "area"
  const heatIds = () => [...selected].filter(usesHeat)
  const updateHousing = setupFootprintLayer(map, dates, selected, refresh)
  const controls = new Map<MapLayer, HTMLButtonElement>()
  const picker = el("layer-picker")
  const toggle = el("open-picker")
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
  const layerHelp: Partial<Record<MapLayer, string>> = {
    firehouses: "FDNY firehouses. Locations do not indicate response times.",
    precincts:
      "NYPD station addresses, not precinct boundaries. Central Park’s station lacks a confirmed map point.",
    hospitals:
      "Hospitals and standalone ERs. Tap a site to check for a listed emergency department. Points show facilities, not entrances or live availability. Call 911 for emergencies.",
    clinics:
      "Fixed diagnostic and treatment centers and extension clinics. Includes specialty care. Check access and hours with each facility.",
    recreation:
      "Choose one or more types. NYC Parks lists primary sports and additional court permit categories. Locations are approximate. Access and condition are unverified.",
    incidents:
      "Filter by offense category. NYPD reports through Sep 2026 use approximate locations.",
    rodents:
      "Each tax lot shows its latest recorded visit in the selected period. Tap for history. Unshaded lots lack matched visits. Results don’t establish current conditions.",
    street_conditions:
      "Streets & construction includes street and sidewalk reports, street work permits and building permits. Permits don’t confirm work is underway.",
    transit: "Tap a subway station or entrance for scheduled departures and routes.",
    bus: "Orange lines show bus routes. Violet lines show dedicated bus lanes. Tap a stop for scheduled departures and connecting stops.",
    bikeLanes:
      "Green lines show protected bike lanes. Blue lines show painted lanes. Tap a Citi Bike station for bikes and open docks.",
    parking:
      "Parking shows blue sign marks and purple metered curbs. Zoom in and tap either for details.",
  }
  const cityOptions = el("city-options")
  let activeTip:
    | { button: HTMLButtonElement; tip: HTMLElement; pinned: boolean; scrollTop: number }
    | undefined
  function hideTip() {
    if (activeTip) activeTip.tip.hidden = true
    activeTip = undefined
  }
  function infoButton(id: string, label: string, description: string) {
    const button = document.createElement("button")
    button.className = "layer-info"
    button.setAttribute("aria-label", `About ${label}`)
    button.append(createElement(Info, { width: 16, height: 16 }))
    const tip = text("div", description)
    tip.id = `${id}-info-tip`
    tip.className = "layer-tip"
    tip.setAttribute("role", "tooltip")
    tip.hidden = true
    picker.append(tip)
    button.setAttribute("aria-describedby", tip.id)
    function open(pinned = false) {
      if (activeTip?.button === button && activeTip.pinned) return
      hideTip()
      activeTip = { button, tip, pinned, scrollTop: cityOptions.scrollTop }
      tip.hidden = false
      const bounds = picker.getBoundingClientRect()
      const anchor = button.getBoundingClientRect()
      const left = anchor.left - bounds.left + (anchor.width - tip.offsetWidth) / 2
      tip.style.left = `${Math.max(8, Math.min(left, bounds.width - tip.offsetWidth - 8))}px`
      const above = anchor.top - bounds.top - tip.offsetHeight
      tip.style.top = `${above >= 0 ? above : anchor.bottom - bounds.top}px`
    }
    button.onpointerenter = (e) => {
      if (e.pointerType === "mouse") open()
    }
    button.onfocus = () => {
      if (button.matches(":focus-visible")) open()
    }
    button.onblur = () => {
      if (activeTip?.button === button) hideTip()
    }
    button.onclick = () =>
      activeTip?.button === button && activeTip.pinned ? hideTip() : open(true)
    button.onpointerleave = tip.onpointerleave = (e) => {
      if (activeTip?.button !== button || activeTip.pinned || button.matches(":focus-visible"))
        return
      if (
        e.relatedTarget instanceof Node &&
        (tip.contains(e.relatedTarget) || button.contains(e.relatedTarget))
      )
        return
      hideTip()
    }
    return button
  }
  cityOptions.addEventListener("scroll", () => {
    if (activeTip && cityOptions.scrollTop !== activeTip.scrollTop) hideTip()
  })
  window.addEventListener("resize", hideTip)
  function show(open: boolean) {
    hideTip()
    parkOptions.open = false
    if (open && selected.has("incidents")) loadOffenses()
    if (open) stopPlayback()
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
      if (activeTip) {
        hideTip()
        return
      }
      show(false)
      toggle.focus()
    }
  })
  document.addEventListener("pointerdown", (e) => {
    if (
      activeTip &&
      e.target instanceof Node &&
      !activeTip.button.contains(e.target) &&
      !activeTip.tip.contains(e.target)
    )
      hideTip()
    if (e.target instanceof Node && !el("map-tools").contains(e.target)) {
      stopPlayback()
      show(false)
    }
  })
  el("clear-layers").onclick = () => {
    market.value = ""
    month.value = month.max
    selected.clear()
    offense = crime.value = ""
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
    if (ids.includes("complaints")) options.classList.add("building-layers")
    for (const id of ids) {
      const [description, color, letter] = mapLayers[id]
      const label = overlayLabels[id] ?? description
      const option = document.createElement("button")
      option.style.setProperty("--route", color)
      const preview = text("span", letter)
      preview.setAttribute("aria-hidden", "true")
      option.append(preview, label)
      if (isFootprintLayer(id)) {
        const detail = text(
          "small",
          id === "complaints" ? "Problems reported" : "Violations issued",
        )
        detail.setAttribute("aria-hidden", "true")
        option.append(detail)
      }
      option.onclick = () => {
        if (usesHeat(id) && !selected.has(id)) market.value = ""
        if (id === "recreation") {
          const enable = !parksActive()
          for (const layer of parkLayers) selected.delete(layer)
          if (enable) selected.add(id)
          parkOptions.open = enable
        } else if (selected.has(id)) selected.delete(id)
        else selected.add(id)
        refresh()
        if (id === "recreation" && parkOptions.open)
          parkOptions.scrollIntoView({ block: "nearest" })
      }
      controls.set(id, option)
      const help = layerHelp[id]
      if (help) {
        // Reserve the first line's trailing space for the independent info button.
        preview.after(document.createElement("i"))
        const wrapper = document.createElement("div")
        wrapper.className = "layer-option"
        wrapper.append(option, infoButton(id, label, help))
        options.append(wrapper)
      } else options.append(option)
    }
    const heading = text("h3", name)
    el("city-options").append(heading, options)
    if (ids.includes("recreation")) {
      controls.get("recreation")!.setAttribute("aria-controls", parkOptions.id)
      cityOptions.append(parkOptions)
    }
    if (ids.includes("incidents")) {
      controls.get("incidents")!.setAttribute("aria-controls", offenseField.id)
      cityOptions.append(offenseField)
    }
  }
  const housingHeading = text("h3", "Housing market")
  housingHeading.append(
    infoButton(
      "market",
      "Housing market",
      "StreetEasy has its own monthly timeline. Turn off market shading to restore other heatmaps.",
    ),
  )
  el("city-options").append(housingHeading, marketControls.panel)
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
  const updateSites = setupActivitySites(map, components, dates, read<LayerPoint>)
  const services = setupServiceLocations(map, selected)
  const rodentLots = setupRodentLots(map, dates, () => selected.has("rodents"))
  async function draw(signal: AbortSignal) {
    if (market.value) {
      const metric = streetMetric(market.value)
      const layer = metric
        ? await streetEasyRentLayer(metric, bedrooms.selectedIndex, month.value, signal)
        : await zipMarketLayer(market.value)
      signal.throwIfAborted()
      map.heatmap(layer.surface, layer.inspect)
      marketLegend.querySelector("b")!.textContent = layer.label
      marketLegend.dataset.change = String(
        metric === "rentGrowth" || metric === "inventoryGrowth" || metric === "saleListRatio",
      )
      el("market-scale").replaceChildren(...layer.scale.map((label) => text("span", label)))
      bedrooms.hidden = timeline.hidden = !metric
      el("market-date").textContent = `${metric ? "StreetEasy" : "Zillow"} · ${layer.month}`
      el("market-note").textContent =
        "coverage" in layer
          ? `${layer.coverage} areas. ${metric === "medianAskingRent" ? "Borders blended. " : ""}Blank: no data.`
          : "Approx. Census areas · Tap for values"
      marketLegend.setAttribute("aria-busy", "false")
      marketLegend.hidden = false
      status.textContent = ""
      if (playing) {
        if (month.value === month.max) stopPlayback()
        else advance = window.setTimeout(step, 650)
      }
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
    const category = ids.includes("incidents") ? offense : ""
    const [rows, land] = await Promise.all([
      Promise.all(
        ids.map(async (id) => {
          if (id === "incidents" && category) {
            const catalog = await crimeCatalog()
            const file = catalog.offenses[category]
            if (
              catalog.snapshot !== index?.incidents.snapshot ||
              !file ||
              !/^crime-[a-f0-9]{12}$/.test(file)
            )
              throw new Error("NYPD offense release mismatch")
            return mobilityFile<LayerCell[]>(file + ".bin")
          }
          return read<LayerCell>(`${id}/overview`, signal)
        }),
      ),
      heatmapLand(signal),
    ])
    signal.throwIfAborted()
    const surfaces = ids.map((id, i) =>
      cityHeatmap(
        ids.includes("incidents") && !inventories.has(id)
          ? rows[i]!.map((row) => row.slice(0, 12) as LayerCell)
          : rows[i]!,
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
      if (id === "incidents" && category) box.append(text("p", category))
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
              ([lat, lon, date, title]) =>
                (fixed || (date >= start && (!ids.includes("incidents") || date < "2026-10-01"))) &&
                (id !== "incidents" || !category || title.split(" · ")[0] === category) &&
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
    if (ids.includes("incidents"))
      notes.push([category, "Reports through Sep 2026"].filter(Boolean).join(" · "))
    el("heat-note").textContent =
      notes.join(" · ") || (ids.length === 1 ? "NYC record density" : "Tap for both ranks")
    legend.style.setProperty("--heat", mapLayers[ids[0]!][1])
    legend.hidden = false
  }
  function schedule() {
    clearTimeout(timer)
    clearTimeout(advance)
    controller?.abort()
    if (!heatIds().length && !market.value) return
    const { signal } = (controller = new AbortController())
    timer = window.setTimeout(
      () => {
        if (marketLegend.hidden) status.textContent = "Loading layers…"
        void draw(signal).catch(() => {
          if (!signal.aborted) {
            map.heatmap()
            stopPlayback()
            marketLegend.hidden = true
            status.textContent = "Layers unavailable. Try again."
          }
        })
      },
      market.value && !marketLegend.hidden ? 65 : 0,
    )
  }
  function refresh() {
    components.clear()
    for (const id of selected) components.add(id)
    if (selected.has("bus")) {
      components.add("busRoutes")
      components.add("busLanes")
    }
    if (selected.has("transit")) components.add("subwayRoutes")
    if (selected.has("bikeLanes")) components.add("citiBike")
    if (selected.has("parking")) components.add("meterZones")
    if (selected.has("street_conditions")) {
      components.add("roadwork")
      components.add("construction")
    }
    void updateSites()
    void services.update()
    void rodentLots.update()
    void updateTransport()
    void updateMobility()
    updateHousing()
    const ids = heatIds()
    pair.hidden = ids.length < 2
    for (const control of [switcher, second]) {
      const arrow = pair.hidden ? "" : control === second ? "↑ " : "→ "
      control.replaceChildren(...ids.map((id) => new Option(arrow + mapLayers[id][0], id)))
      control.selectedIndex = ids.length - (control === second || pair.hidden ? 1 : 2)
      control.disabled = ids.length <= 2
    }
    const facilities = parkLayers.filter((id) => selected.has(id))
    for (const [id, option] of controls)
      option.setAttribute(
        "aria-pressed",
        String(id === "recreation" ? parksActive() : selected.has(id)),
      )
    if (offenseField.hidden && selected.has("incidents") && !picker.hidden) loadOffenses()
    offenseField.hidden = !selected.has("incidents")
    parkOptions.hidden = !parksActive()
    for (const [id, input] of facilityInputs) input.checked = selected.has(id)
    facilitySelection.textContent =
      facilities.length > 2
        ? `${facilities.length} facility types selected`
        : facilities.map((id) => mapLayers[id][0]).join(", ")
    const count = selected.size - Math.max(0, facilities.length - 1) + Number(!!market.value)
    el("layer-count").textContent = count ? String(count) : ""
    const metric = streetMetric(market.value)
    if (metric) setMonth(month.value)
    else stopPlayback()
    marketControls.sync()
    const heatKey = metric
      ? `${metric}:${bedrooms.value}:${month.value}`
      : market.value || `${dates.value}:${ids.join(",")}:${offense}`
    if (legend.dataset.selection !== heatKey) {
      legend.dataset.selection = heatKey
      legend.hidden = true
      if (metric && !marketLegend.hidden && !timeline.hidden) {
        marketLegend.setAttribute("aria-busy", "true")
        el("market-date").textContent = `Loading ${month.value}…`
      } else {
        map.heatmap()
        marketLegend.hidden = true
      }
      status.textContent = ""
      schedule()
    }
    changed()
  }
  map.onMove(changed)
  return {
    selected,
    setNearbyInspections: rodentLots.setNearby,
    setServiceOrigin: services.setOrigin,
    market,
    marketParams(): Record<string, string> {
      const params: Record<string, string> = {}
      if (selected.has("incidents") && offense) params.offense = offense
      if (!market.value) return params
      params.market = market.value
      const metric = streetMetric(market.value)
      if (metric && month.value !== month.max) params.month = month.value
      if (metric && metric !== "medianAskingRent" && bedrooms.selectedIndex > 0)
        params.cut = bedrooms.value
      return params
    },
    refresh,
    restore(value: string | null, measure: string | null, params: URLSearchParams) {
      stopPlayback()
      market.value = measure ?? ""
      if (!market.value) market.value = ""
      syncCut(params.get("cut"))
      setMonth(params.get("month") ?? month.max)
      selected.clear()
      const legacy = new Map([
        ["emergency", "hospitals"],
        ["busFrequency", "bus"],
        ["trainFrequency", "transit"],
        ["busRoutes", "bus"],
        ["busLanes", "bus"],
        ["subwayRoutes", "transit"],
        ["citiBike", "bikeLanes"],
        ["meterZones", "parking"],
        ["roadwork", "street_conditions"],
        ["construction", "street_conditions"],
      ])
      for (const key of value?.split(",") ?? []) {
        const id = legacy.get(key) ?? key
        if (id !== "amenities" && Object.hasOwn(mapLayers, id)) selected.add(id as MapLayer)
      }
      offense = selected.has("incidents") ? (params.get("offense") ?? "") : ""
      crime.value = offense
      show(false)
      refresh()
    },
    async sources(target: HTMLElement) {
      const data: LayerInventory = index ?? (await (await fetch(`${root}/index.json`)).json())
      const transport = await transportCatalog().catch(() => undefined)
      const mobility = await mobilityFile<{ layers: Partial<LayerInventory> }>("index.json").catch(
        () => undefined,
      )
      for (const id of Object.keys(mapLayers) as MapLayer[]) {
        if (isFootprintLayer(id) || id === "amenities" || Object.hasOwn(serviceLayers, id)) continue
        const source = isMobility(id)
          ? mobility?.layers[mobilityDataset(id)]
          : isTransport(id)
            ? transport?.[id]
            : data[id]
        target.append(
          text("h3", mapLayers[id][0]),
          text("p", source?.note ?? "Inventory unavailable"),
          text("p", source ? `Snapshot ${source.snapshot}` : ""),
        )
      }
      await serviceSources(target)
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
