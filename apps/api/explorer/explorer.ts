import {
  leafletMap,
  osmCredit,
  sourceButton,
  homeView,
  type BuildingChoices,
  type MapView,
} from "./investigation-map"
import { setupCityLayers, parseMapView, mapCoordinates } from "./city-layers"
import { setupDevelopment } from "./development"
import { inspectionSource } from "./rodent-lots"
import { mapLayers } from "../src/map-layers"
import { showAddressMarket } from "./zillow-market-layer"
import {
  createIcons,
  Search,
  CalendarDays,
  ArrowRight,
  ArrowLeft,
  MapPin,
  Map as MapIcon,
  LocateFixed,
  MessagesSquare,
  Maximize2,
  Minimize2,
  Bookmark,
  BookOpen,
  Layers,
  X,
} from "lucide"
import { activityChart, evidenceDate, monthlyEvidence } from "./evidence-timeline"
import { summarizeHousing } from "../src/hpd-events"
import type { NycAddressPoint } from "../src/nyc-address"
import {
  answerQuestion,
  planQuestion,
  inspectionNote,
  type InvestigationRecord,
} from "./investigation-agent"
import { rememberAddress, setupDiscovery } from "./address-discovery"
import { setupShortlist } from "./shortlist"
import { normalizeListingAddress } from "../src/nyc-address"
import { renderProperties } from "./properties"
import { renderRenterSummary } from "./renter-summary"
import { groupHpdFilings, hpdBreakdown, renderHpdFiling } from "./hpd-records"
import { renderHousingTrends } from "./housing-trends"
import type { NeighborhoodLayer } from "../src/neighborhood-layers"
import { explorerNeighborhoodLayers, renderNeighborhood } from "./neighborhood"
import { clusterReports } from "./report-clusters"
import { renderNearbyPlaces } from "./nearby-places"
import { showNeighborhood } from "./address-neighborhood"

createIcons({
  icons: {
    Search,
    CalendarDays,
    ArrowRight,
    ArrowLeft,
    MapPin,
    Map: MapIcon,
    LocateFixed,
    X,
    MessagesSquare,
    Maximize2,
    Minimize2,
    Bookmark,
    BookOpen,
    Layers,
  },
})
const el = (id: string) => document.getElementById(id)!
const main = document.querySelector("main")!
const sidebar = document.querySelector("aside")!
const field = document.querySelector("input")!
const welcome = el("welcome-copy")
const enterMap = el("explore-map") as HTMLButtonElement
function syncExplorerRoute() {
  const url = new URL(location.href)
  url.searchParams.delete("first")
  // Existing shared maps, investigations and 3D links used the root path.
  if (
    url.pathname === "/" &&
    (url.hash || url.searchParams.has("mode") || url.searchParams.has("flatbush"))
  )
    url.pathname = "/map"
  if (url.href !== location.href) history.replaceState(history.state, "", url)
  const welcoming = url.pathname === "/"
  document.body.classList.toggle("welcoming", welcoming)
  welcome.hidden = enterMap.hidden = !welcoming
  main.inert = welcoming
  field.placeholder = welcoming ? "Search a NYC address" : "Search address"
}
syncExplorerRoute()
enterMap.disabled = true
function finishWelcome() {
  if (welcome.hidden) return
  history.pushState(null, "", "/map" + location.search)
  syncExplorerRoute()
  window.dispatchEvent(new Event("resize"))
}
enterMap.onclick = () => {
  finishWelcome()
  el("open-picker").focus({ preventScroll: true })
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !welcome.hidden && event.target !== field) enterMap.click()
})
const dates = document.querySelector("select")!
const dialog = document.querySelector("dialog")!
const expand = el("expand-address")
expand.onclick = () => {
  const expanded = document.querySelector("main")!.classList.toggle("expanded")
  expand.setAttribute("aria-expanded", String(expanded))
  expand.title = expanded ? "Collapse address details" : "Expand address details"
  expand.setAttribute("aria-label", expand.title)
  if (matchMedia("(max-width: 780px)").matches) {
    if (expanded) el("panel").scrollIntoView({ block: "start" })
    else document.querySelector("main")!.scrollIntoView({ block: "start" })
  }
}
el("close").onclick = () => dialog.close()
el("map").addEventListener(
  "click",
  (event) => {
    if (!(event.target instanceof Element) || event.target.id !== "credits") return
    if (sidebar.hidden) {
      const sources = el("map-sources") as HTMLDialogElement
      const content = sources.querySelector("div")!
      content.replaceChildren(
        ...Array.from(el("sources").querySelectorAll(":scope > p"), (p) => p.cloneNode(true)),
      )
      sources.showModal()
      void city.sources(content).catch(() => content.append("Layer sources unavailable."))
      return
    }
    showChat(false)
    const details = el("sources") as HTMLDetailsElement
    details.open = true
    details.querySelector("summary")!.focus()
    details.scrollIntoView({ block: "nearest" })
  },
  true,
)
const buildingChoices = setupDiscovery(field, ({ address, addressVersion, addressPointId }) =>
  search({ address, addressVersion, addressPointId }),
)
const choices: BuildingChoices = (bin, content) =>
  void buildingChoices(bin, origin.addressVersion, content)
const dimensionStatus = el("dimension-status")
const cityView = el("city-view") as HTMLButtonElement
cityView.disabled = false
cityView.onclick = () => {
  dimensionStatus.textContent = "Loading the vector map…"
}
el("flat-view").onclick = () => dimensionStatus.replaceChildren()
function flatMap(fallback = false) {
  cityView.onclick = () => {
    if (fallback) {
      dimensionStatus.textContent = "3D requires WebGL 2 and the vector map."
      return
    }
    const url = new URL(location.href)
    url.searchParams.set("map", "vector")
    url.searchParams.set("mode", "3d")
    // The MapLibre world is twice the width of Leaflet at the same zoom.
    const hash = new URLSearchParams(url.hash.slice(1))
    if (!hash.has("address")) {
      const view = map.view()
      hash.set("view", mapCoordinates({ ...view, zoom: Math.max(12, view.zoom - 1) }))
      if (!hash.has("market") && city.market.value) hash.set("market", city.market.value)
      url.hash = hash.toString()
    }
    location.assign(url)
  }
  if (fallback) cityView.click()
  return leafletMap(choices)
}
const map =
  new URLSearchParams(location.search).get("map") === "vector"
    ? await import("./vector-map.js")
        .then((m) => m.vectorMap(choices, sourceButton, osmCredit))
        .catch((error) => {
          console.warn("Vector map unavailable; using Leaflet", error)
          el("map").replaceChildren()
          return flatMap(true)
        })
    : flatMap()
const topics = {
  noise: mapLayers.noise,
  illegal_parking: mapLayers.illegal_parking,
  sanitation: mapLayers.sanitation,
  street_conditions: mapLayers.street_conditions,
  rodents: mapLayers.rodents,
} as const
type Topic = keyof typeof topics
function layerBullet(topic: Topic) {
  const bullet = document.createElement("span")
  bullet.className = "bullet"
  bullet.setAttribute("aria-hidden", "true")
  bullet.style.setProperty("--route", topics[topic][1])
  bullet.textContent = topics[topic][2]
  return bullet
}
type Origin = { address: string; addressPointId?: string; addressVersion?: string }
type Nearby = Extract<InvestigationRecord, { location: unknown }>
type RecordItem = InvestigationRecord
type Page = {
  queryId: string
  query: {
    area: { origin: Origin; radiusMeters?: number }
    snapshotId: string
    capability: string
    period: { fromInclusive: string; toExclusive: string }
  }
  resolution: NycAddressPoint
  evidence: RecordItem[]
  nextCursor: string | null
  warnings: string[]
  total: number
  summary: Record<string, number>
  snapshot?: {
    fromInclusive: string
    toExclusive: string
    files?: { retrievedAt?: string }[]
    sources?: { retrievedAt?: string }[]
  }
}
type Failure = { error: string; addressVersion?: string; candidates?: NycAddressPoint[] }
type Result = Page | Failure
let radius = 250
let origin: Origin = { address: field.value }
let request = new AbortController()
const hidden = new Set<Topic>()
const count = (n: number) => n.toLocaleString("en-US")
function button(label: string, action: () => void) {
  const b = document.createElement("button")
  b.textContent = label
  b.onclick = action
  return b
}
function describe(item: RecordItem) {
  if ("inspectedAt" in item)
    return item.result ? `Rodent inspection · ${item.result}` : "Rodent inspection"
  if ("createdAt" in item) return `${item.complaintType} · ${item.agency} · ${item.status}`
  if (item.kind === "violation")
    return `Class ${item.violationClass} violation · ${item.violationStatus} · ${item.currentStatus}`
  return `${item.minor} · ${item.code} · ${item.problemStatus}${item.duplicate ? " · Duplicate" : ""}`
}
function records(title: string, page: Page, items: RecordItem[]) {
  const { capability, area, period } = page.query
  const hpd = capability === "housing_conditions"
  const first = items[0]
  const layer =
    first && "topic" in first
      ? first.topic
      : capability === "rodent_inspections"
        ? "rodents"
        : undefined
  const series = layer ? topics[layer][1] : "#171717"
  el("record-source").textContent = hpd
    ? "HPD · Building history"
    : capability === "service_requests"
      ? "NYC 311 · Neighborhood"
      : "NYC Health · Neighborhood"
  el("heading").textContent = title
  if (layer) el("heading").prepend(layerBullet(layer))
  el("record-context").textContent =
    `${page.resolution.address}${area.radiusMeters ? ` · ${area.radiusMeters} m` : ""} · ${dates.selectedOptions[0]!.textContent}`
  const content = el("details")
  content.replaceChildren()
  dialog.classList.toggle("hpd-dialog", hpd)
  if (hpd) content.append(hpdBreakdown(items.filter((item) => "kind" in item)))
  const note = document.createElement("p")
  note.textContent = hpd
    ? `Reports use receipt dates; violations use inspection dates. Status reflects collection time. Closure doesn’t confirm repairs. Links open live NYC Open Data records (JSON), which may have changed.`
    : capability === "service_requests"
      ? "Several requests can describe one incident. Nearby reports don’t establish conditions at this building."
      : inspectionNote(items)
  const months = monthlyEvidence(items, period)
  const total = document.createElement("b")
  total.setAttribute("role", "status")
  const reset = button("All months", () => filter(""))
  const toolbar = document.createElement("div")
  toolbar.className = "record-tools"
  const sort = document.createElement("select")
  sort.setAttribute("aria-label", "Record order")
  sort.add(new Option("Newest first", "new"))
  sort.add(new Option("Oldest first", "old"))
  if (!hpd) sort.add(new Option("Nearest first", "near"))
  toolbar.append(total, reset, sort)
  let month = ""
  const chart = activityChart(months, hpd ? "#ffcf16" : series, (key) =>
    filter(key === month ? "" : key),
  )
  sort.onchange = () => filter(month)
  const list = document.createElement("div")
  list.className = "record-list"
  const instruction = document.createElement("p")
  instruction.className = "chart-label"
  instruction.textContent =
    hpd && items.every((item) => "complaintId" in item)
      ? "Problems by month · Select a month to filter complaints"
      : "Select a month to filter these records"
  if (!hpd) content.append(note)
  if (months.length > 1) content.append(instruction, chart)
  content.append(toolbar)
  const source = document.createElement("details")
  const label = document.createElement("summary")
  label.textContent = "Source notes & pinned investigation query"
  source.append(label)
  for (const text of page.warnings) {
    const p = document.createElement("p")
    p.textContent = text
    source.append(p)
  }
  const pre = document.createElement("pre")
  pre.textContent = JSON.stringify(page.query, null, 2)
  source.append(pre)
  if (hpd) {
    const retrieved = [
      ...new Set(
        page.snapshot?.files?.map((file) => file.retrievedAt?.slice(0, 10)).filter(Boolean),
      ),
    ].sort()
    if (retrieved.length) note.append(` Snapshot collected ${retrieved.join(", ")}.`)
    content.append(list, note, source)
  } else content.append(source, list)
  let offset = 0
  let rows: RecordItem[] = []
  let filings: ReturnType<typeof groupHpdFilings> = []
  function filter(key: string) {
    month = key
    const selected = months.find((m) => m.key === month)
    for (const column of chart.querySelectorAll("button"))
      column.setAttribute("aria-pressed", String(column.dataset.month === key))
    reset.hidden = !month
    rows = items.filter((item) => evidenceDate(item).startsWith(month))
    const timestamp = (item: RecordItem) =>
      "createdAt" in item ? item.createdAt : "inspectedAt" in item ? item.inspectedAt : item.date
    rows.sort((a, b) =>
      sort.value === "near" && "distanceMeters" in a && "distanceMeters" in b
        ? a.distanceMeters - b.distanceMeters
        : (sort.value === "old" ? 1 : -1) * timestamp(a).localeCompare(timestamp(b)),
    )
    total.textContent = `${count(rows.length)} ${rows.length === 1 ? "record" : "records"}${selected ? ` · ${selected.label}` : ""}`
    if (hpd) {
      filings = groupHpdFilings(rows.filter((row) => "kind" in row))
      const type = items.every((item) => "complaintId" in item) ? "complaint" : "filing"
      total.textContent = `${count(filings.length)} ${type}${filings.length === 1 ? "" : "s"}${selected ? ` · ${selected.label}` : ""}`
    }
    offset = 0
    list.replaceChildren()
    if (!rows.length) list.textContent = "No matching records for this period."
    more.click()
  }
  const more = button("Show more records", () => {
    more.remove()
    if (hpd) {
      list.append(...filings.slice(offset, offset + 50).map(renderHpdFiling))
      offset += 50
      if (offset < filings.length) list.append(more)
      return
    }
    for (const item of rows.slice(offset, offset + 50)) {
      const row = document.createElement("div")
      const date = document.createElement("time")
      date.dateTime = evidenceDate(item)
      date.textContent = new Date(date.dateTime).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
        day: "numeric",
        timeZone: "UTC",
      })
      const description = document.createElement("b")
      description.textContent = describe(item)
      row.append(date, description)
      const id = document.createElement("p")
      id.textContent =
        `ID ${item.sourceId}` +
        ("distanceMeters" in item
          ? ` · ${Math.round(item.distanceMeters)} m away`
          : "complaintId" in item
            ? ` · Complaint ${item.complaintId}`
            : "")
      row.append(id)
      if ("inspectedAt" in item) {
        const source = document.createElement("a")
        source.href = inspectionSource(item.sourceId)
        source.target = "_blank"
        source.rel = "noreferrer"
        source.textContent = "NYC Health record ↗"
        row.append(source)
      } else if ("location" in item) {
        const locate = button("Show on map", () => {
          dialog.close()
          const info = document.createElement("div")
          info.textContent = `${describe(item)} · ${evidenceDate(item)} · ID ${item.sourceId}`
          map.locate(item.location, info)
          el("map").scrollIntoView({ block: "nearest" })
        })
        locate.className = "locate"
        row.append(locate)
      }
      list.append(row)
    }
    offset += 50
    if (offset < rows.length) list.append(more)
  })
  filter("")
  dialog.showModal()
  dialog.scrollTop = 0
}
async function fetchRecords(body: object, signal: AbortSignal): Promise<Result> {
  async function post(payload: object): Promise<Result> {
    const response = await fetch("/v1/investigations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal,
    })
    if (response.type === "opaqueredirect" || [401, 403].includes(response.status))
      return { error: "Access required. Reload the page and sign in again." }
    if (response.status === 429)
      return { error: "Too many record requests. Wait a minute and try again." }
    const data = await response.json().catch(() => null)
    if (data && typeof data.error === "string") return data as Failure
    if (!response.ok || !Array.isArray(data?.evidence))
      return { error: `Records unavailable (HTTP ${response.status}). Try again.` }
    return data as Page
  }
  try {
    const result = await post(body)
    if ("error" in result) return result
    while (result.nextCursor) {
      const next = await post({ ...result.query, cursor: result.nextCursor })
      if ("error" in next) return next
      if (next.queryId !== result.queryId) throw new Error("Investigation page changed query")
      result.evidence.push(...next.evidence)
      result.nextCursor = next.nextCursor
    }
    if (result.evidence.length !== result.total) throw new Error("Incomplete investigation")
    return result
  } catch {
    return { error: "Could not load all records. Try again." }
  }
}
function renderHousing(page: Result) {
  const target = el("housing")
  el("issue-period").textContent = dates.selectedOptions[0]!.textContent
  el("condition-period").textContent =
    `${dates.selectedOptions[0]!.textContent} · Reports and inspections within ${radius} m`
  el("all-hpd").hidden = "error" in page
  if ("error" in page) {
    target.textContent = page.error
    return
  }
  const problems = page.evidence.filter((item) => "kind" in item && item.kind === "problem")
  const violations = page.evidence.filter((item) => "kind" in item && item.kind === "violation")
  el("all-hpd").onclick = () => records("All building records", page, page.evidence)
  const complaints = page.summary.complaints!
  const period = button(
    `${count(problems.length)} ${problems.length === 1 ? "problem" : "problems"} reported in ${count(complaints)} HPD ${complaints === 1 ? "complaint" : "complaints"} ›`,
    () => records("Complaint problems", page, problems),
  )
  period.className = "summary-period"
  const summary = renderRenterSummary(
    page.evidence.filter((item) => "kind" in item),
    (label, rows) => records(label, page, rows),
  )
  const all = button("All violations", () => records("Violations", page, violations))
  const total = document.createElement("b")
  total.textContent = count(violations.length)
  all.append(total)
  all.className = "all-violations"
  summary.firstElementChild!.append(all)
  target.replaceChildren(period, summary)
}
function updateRadius() {
  if (sidebar.hidden) return
  const local = document.querySelector("#layers input:checked,#nearby details[open]")
  map.showRadius(document.querySelector("#places details[open]") ? 500 : local ? radius : null)
}
for (const id of ["places", "nearby"]) el(id).addEventListener("toggle", updateRadius, true)
let refreshClusters: (() => void) | undefined
map.onMove(() => refreshClusters?.())
function renderLayers(services: Result, inspections: Result) {
  const target = el("layers")
  target.replaceChildren()
  const points: Nearby[] = []
  for (const result of [services, inspections]) {
    if ("error" in result) {
      target.append(
        document.createTextNode(`${result === services ? "311" : "Inspections"}: ${result.error} `),
      )
      continue
    }
    for (const item of result.evidence) {
      if (!("location" in item)) continue
      points.push(item)
    }
  }
  const markers = map.group("reports")
  const topicOf = (item: Nearby) => ("topic" in item ? item.topic : "rodents")
  let scale = 0
  let items: Nearby[] = []
  function redraw() {
    scale = map.worldPixels()
    markers.clear()
    for (const { location, items: visible } of clusterReports(items, scale)) {
      const popup = document.createElement("div")
      if (visible.length > 1) popup.append(`${count(visible.length)} records in this group`)
      for (const key of new Set(visible.map(topicOf))) {
        const selected = visible.filter((i) => topicOf(i) === key)
        const page = key === "rodents" ? inspections : services
        if ("error" in page) continue
        const showRecords = button(`${topics[key][0]} · ${count(selected.length)} →`, () =>
          records(topics[key][0], page, selected),
        )
        showRecords.prepend(layerBullet(key))
        popup.append(showRecords)
      }
      const key = topicOf(visible[0]!)
      markers.add({
        at: location,
        popup,
        radius: visible.length === 1 ? 6 : Math.max(13, 7 + String(visible.length).length * 3.5),
        ...(visible.length > 1 ? { count: visible.length } : {}),
        weight: 2,
        color: visible.every((i) => topicOf(i) === key) ? topics[key][1] : "#222",
      })
    }
  }
  function update() {
    items = points.filter((i) => "topic" in i && !hidden.has(i.topic))
    city.setNearbyInspections(
      hidden.has("rodents") || "error" in inspections
        ? undefined
        : {
            ids: new Set(inspections.evidence.map((item) => item.sourceId)),
            snapshot: inspections.query.snapshotId,
          },
    )
    el("visibility").textContent = target.querySelector("input:checked") ? "Hide all" : "Show all"
    updateRadius()
    redraw()
  }
  for (const key of Object.keys(topics) as Topic[]) {
    const result = key === "rodents" ? inspections : services
    if ("error" in result) continue
    const [name] = topics[key]
    const items = result.evidence.filter((i) => "location" in i && topicOf(i) === key)
    const row = document.createElement("div")
    const toggle = document.createElement("input")
    toggle.type = "checkbox"
    toggle.checked = !hidden.has(key)
    toggle.setAttribute("aria-label", `Show ${name}`)
    const control = document.createElement("label")
    control.title = `Toggle ${name} on the map`
    control.append(toggle, layerBullet(key))
    toggle.onchange = () => {
      if (toggle.checked) hidden.delete(key)
      else hidden.add(key)
      update()
      syncView()
    }
    const open = button(name, () => records(name, result, items))
    const total = document.createElement("b")
    total.textContent = `${count(items.length)}  ›`
    open.append(total)
    row.append(control, open)
    target.append(row)
  }
  el("visibility").hidden = !target.querySelector("input")
  el("visibility").onclick = () => {
    const show = !target.querySelector("input:checked")
    for (const key of Object.keys(topics) as Topic[])
      if (show) hidden.delete(key)
      else hidden.add(key)
    for (const input of target.querySelectorAll("input")) input.checked = show
    update()
    syncView()
  }
  update()
  refreshClusters = () => {
    if (items.length && map.worldPixels() !== scale) redraw()
  }
}
let snapshots: Record<string, string> = {}
const names = ["service_requests", "rodent_inspections", "housing_conditions"] as const
let active: Result[] = []
const enabled = new Set<NeighborhoodLayer>()
const shortlist = setupShortlist(el("shortlist"), restore)
el("saved").onclick = shortlist.open
let returnView: MapView = homeView
const homeMarket = "neighborhood"
let restoring = false
const city = setupCityLayers(map, dates, () => {
  if (restoring) return
  el("copy-map").textContent = "Copy map link"
  if (sidebar.hidden) syncMap()
  else if (active.length) syncView()
})
const development = setupDevelopment(map, city)
function syncMap() {
  if (!welcome.hidden) return
  const current = map.view()
  const view = mapCoordinates(current)
  const params = new URLSearchParams({
    view,
    overlays: [...city.selected].join(","),
    ...city.marketParams(),
    date: dates.value,
  })
  const clean =
    !city.selected.size &&
    city.market.value === homeMarket &&
    !params.has("month") &&
    dates.selectedIndex === 0 &&
    current.zoom === homeView.zoom &&
    Math.abs(current.latitude - homeView.latitude) < 0.0001 &&
    Math.abs(current.longitude - homeView.longitude) < 0.0001
  history.replaceState(null, "", location.pathname + location.search + (clean ? "" : "#" + params))
}
function showMap(view: MapView) {
  city.setNearbyInspections()
  refreshClusters = undefined
  locationRequest++
  request.abort()
  active = []
  snapshots = {}
  shortlist.update(null)
  origin = { address: "" }
  field.value = ""
  showChat(false)
  sidebar.hidden = true
  main.classList.add("home")
  main.classList.remove("expanded")
  expand.setAttribute("aria-expanded", "false")
  expand.title = "Expand address details"
  expand.setAttribute("aria-label", expand.title)
  el("center").hidden = true
  el("status").replaceChildren()
  hidden.clear()
  enabled.clear()
  city.setServiceOrigin()
  development.address()
  map.reset()
  map.move(view)
  window.scrollTo(0, 0)
  city.refresh()
}
el("close-address").onclick = () => showMap(returnView)
let locationRequest = 0
el("locate").onclick = () => {
  const id = ++locationRequest
  const status = el("layer-status")
  if (!navigator.geolocation) {
    status.textContent = "Location unavailable."
    return
  }
  status.textContent = "Locating…"
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (id !== locationRequest) return
      const view = parseMapView(`${coords.latitude},${coords.longitude},16`)
      if (!view) {
        status.textContent = "Location outside the NYC map."
        return
      }
      status.textContent = ""
      map.move(view)
    },
    () => {
      if (id !== locationRequest) return
      status.textContent = "Location unavailable. Search an address instead."
    },
    { timeout: 8000 },
  )
}
function syncView() {
  const first = active.find((r): r is Page => !("error" in r))
  if (!first || !origin.addressVersion || !origin.addressPointId) return
  const hash =
    "#" +
    new URLSearchParams({
      address: origin.address,
      point: origin.addressPointId,
      version: origin.addressVersion,
      date: dates.value,
      radius: String(radius),
      hidden: [...hidden].sort().join(","),
      layers: [...enabled].sort().join(","),
      ...(city.selected.size ? { overlays: [...city.selected].join(",") } : {}),
      ...city.marketParams(),
      ...Object.fromEntries(Object.entries(snapshots).sort()),
    })
  history.replaceState(null, "", hash)
  el("share").textContent = "Copy link"
  const [service, inspections, housing] = active
  shortlist.update({
    hash,
    address: first.resolution.address,
    bin: first.resolution.bin,
    radius,
    period: dates.selectedOptions[0]!.textContent!,
    ...(service && !("error" in service) ? { services: service.summary } : {}),
    ...(inspections && !("error" in inspections) ? { inspections: inspections.total } : {}),
    ...(housing && !("error" in housing)
      ? { housing: summarizeHousing(housing.evidence.filter((row) => "kind" in row)) }
      : {}),
  })
}
el("share").onclick = async () => {
  const url = location.href
  try {
    await navigator.clipboard.writeText(url)
    el("share").textContent = "Copied"
  } catch {
    window.prompt("Copy this investigation link", url)
  }
}
function restore(hash: string) {
  development.route()
  const params = new URLSearchParams(hash.slice(1))
  if (development.active()) {
    params.delete("overlays")
    params.delete("market")
  }
  if (!hash || (!params.has("address") && params.has("view"))) {
    restoring = true
    dates.value = [...dates.options].some((o) => o.value === params.get("date"))
      ? params.get("date")!
      : dates.options[0]!.value
    city.restore(
      params.get("overlays"),
      hash || development.active() ? params.get("market") : homeMarket,
      params,
    )
    showMap(
      parseMapView(params.get("view")) ??
        (development.active() ? { latitude: 40.64085, longitude: -73.9618, zoom: 17 } : homeView),
    )
    restoring = false
    syncMap()
    return
  }
  const address = params.get("address"),
    addressVersion = params.get("version"),
    addressPointId = params.get("point"),
    date = params.get("date"),
    meters = Number(params.get("radius"))
  const pins: Record<string, string> = {}
  const valid = (id: string | null) => !!id && /^[a-f0-9]{64}$/.test(id)
  for (const key of [...names, ...explorerNeighborhoodLayers, "properties", "bus"]) {
    const pin = params.get(key)
    if (pin !== null) pins[key] = pin
  }
  if (
    !address ||
    address.length > 200 ||
    !addressVersion ||
    !valid(addressVersion) ||
    !addressPointId ||
    !/^\d+$/.test(addressPointId) ||
    !date ||
    ![...dates.options].some((o) => o.value === date) ||
    ![100, 250, 500].includes(meters) ||
    !Object.values(pins).every(valid) ||
    !names.some((k) => pins[k])
  ) {
    sidebar.hidden = false
    main.classList.remove("home")
    el("status").textContent =
      "This investigation link is incomplete. Search for an address to start again."
    return
  }
  dates.value = date
  restoring = true
  city.restore(params.get("overlays"), params.get("market"), params)
  restoring = false
  setRadius(meters)
  hidden.clear()
  enabled.clear()
  for (const key of Object.keys(topics) as Topic[])
    if (params.get("hidden")?.split(",").includes(key)) hidden.add(key)
  for (const key of explorerNeighborhoodLayers)
    if (params.get("layers")?.split(",").includes(key)) enabled.add(key)
  search({ address, addressVersion, addressPointId }, pins)
}
let chatting = false
const question = document.querySelector<HTMLInputElement>("#question input")!
const thread = el("thread")
let previous: Parameters<typeof planQuestion>[1]
function showChat(open: boolean) {
  chatting = open
  el("chat").hidden = !open
  el("panel").hidden = open || !active.length
  el("overview").setAttribute("aria-pressed", String(!open))
  el("ask").setAttribute("aria-pressed", String(open))
  document.querySelector("aside")!.scrollTop = 0
  if (open) question.focus()
}
el("ask").onclick = () => showChat(true)
el("overview").onclick = () => showChat(false)
el("clear").onclick = () => {
  for (const turn of thread.querySelectorAll(".turn")) turn.remove()
  previous = undefined
  question.value = ""
  question.focus()
}
function setRadius(value: number) {
  radius = value
  for (const b of el("radius").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(parseInt(b.textContent!) === radius))
}
async function askQuestion(text: string) {
  if (!text || question.disabled) return
  question.value = ""
  const turn = document.createElement("div")
  turn.className = "turn"
  const prompt = document.createElement("b")
  prompt.textContent = text
  const reply = document.createElement("p")
  turn.append(prompt, reply)
  thread.append(turn)
  const plan = planQuestion(text, previous)
  if ("message" in plan) reply.textContent = plan.message
  else {
    if ((plan.meters && plan.meters !== radius) || (plan.from && plan.from !== dates.value)) {
      if (plan.meters) setRadius(plan.meters)
      if (plan.from) dates.value = plan.from
      if (!(await explore())) {
        reply.textContent = "I couldn’t complete that search."
        return
      }
    }
    const index = names.indexOf(plan.source)
    const page = active[index]
    if (!page || "error" in page) reply.textContent = page?.error ?? "Search for an address first."
    else {
      previous = plan.subject
      const answer = answerQuestion(plan, page.evidence)
      const context = document.createElement("small")
      context.textContent =
        plan.source === "housing_conditions"
          ? `${page.resolution.address} · ${dates.selectedOptions[0]!.textContent}`
          : el("context").textContent
      reply.textContent = answer.text
      const saved = {
        origin,
        radius,
        date: dates.value,
        snapshots: { ...snapshots },
        hidden: [...hidden],
        enabled: [...enabled],
        queryId: page.queryId,
      }
      const cite = button(
        `View evidence · ${count(answer.items.length)} ${answer.items.length === 1 ? "record" : "records"} →`,
        async () => {
          if (question.disabled) return
          origin = saved.origin
          field.value = origin.address
          dates.value = saved.date
          snapshots = { ...saved.snapshots }
          hidden.clear()
          for (const key of saved.hidden) hidden.add(key)
          enabled.clear()
          for (const key of saved.enabled) enabled.add(key)
          setRadius(saved.radius)
          if (!(await explore())) return
          const restored = active[index]
          if (!restored || "error" in restored || restored.queryId !== saved.queryId) {
            el("status").textContent = "The cited investigation is unavailable."
            return
          }
          const citation = answerQuestion(plan, restored.evidence)
          records(citation.title, restored, citation.items)
        },
      )
      turn.append(context, cite)
    }
  }
  if (thread.querySelectorAll(".turn").length > 20) thread.querySelector(".turn")?.remove()
  thread.scrollTop = thread.scrollHeight
}
el("question").onsubmit = (e) => {
  e.preventDefault()
  void askQuestion(question.value.trim())
}
for (const example of el("examples").querySelectorAll("button"))
  example.onclick = () => void askQuestion(example.textContent!)
async function explore() {
  city.setNearbyInspections()
  refreshClusters = undefined
  request.abort()
  request = new AbortController()
  const { signal } = request
  const status = el("status")
  active = []
  shortlist.update(null)
  city.setServiceOrigin()
  map.reset()
  question.disabled = true
  el("context").textContent = ""
  status.textContent = "Loading records…"
  el("panel").hidden = true
  el("center").hidden = true
  const load = (capability: string) =>
    fetchRecords(
      {
        capability,
        city: "us-ny-nyc",
        snapshotId: snapshots[capability],
        area: { origin, ...(capability === "housing_conditions" ? {} : { radiusMeters: radius }) },
        period: { fromInclusive: dates.value, toExclusive: "2026-12-01" },
      },
      signal,
    )
  const results = await Promise.all(names.map(load))
  if (signal.aborted) return
  const first = results.find((r): r is Page => !("error" in r))
  if (!first) {
    const failure = results[0] as Failure
    status.textContent =
      failure.error === "Address release unavailable"
        ? "Address release unavailable. Search again to use the latest addresses."
        : failure.error
    for (const candidate of failure.candidates ?? []) {
      status.append(
        button(
          `${candidate.address} · BIN ${candidate.bin} · ${candidate.alias ? "Approximate building" : `Entrance ${candidate.addressPointId}`}`,
          () => {
            origin = {
              address: origin.address,
              addressVersion: failure.addressVersion!,
              addressPointId: candidate.addressPointId,
            }
            void explore()
          },
        ),
      )
    }
    return
  }
  origin = first.query.area.origin
  for (const [i, result] of results.entries()) {
    if ("error" in result) continue
    if (
      result.query.area.origin.addressVersion !== origin.addressVersion ||
      result.resolution.addressPointId !== origin.addressPointId
    ) {
      status.textContent = "Address data changed. Search again."
      return
    }
    snapshots[names[i]!] = result.query.snapshotId
  }
  status.replaceChildren()
  active = results
  question.disabled = false
  el("panel").hidden = chatting
  el("context").textContent =
    `${first.resolution.address} · ${radius} m · ${dates.selectedOptions[0]!.textContent}`
  const { address, bin, zip, location } = first.resolution
  rememberAddress({
    address,
    bin,
    approximate: !!first.resolution.alias,
    addressVersion: origin.addressVersion!,
    addressPointId: origin.addressPointId!,
  })
  const [street, borough] = address
    .toLowerCase()
    .replace(/\b[a-z]/g, (s) => s.toUpperCase())
    .split(",")
  document.querySelector("h1")!.textContent = street!.replace(/Grand Conc$/, "Grand Concourse")
  const district = el("district")
  district.textContent = `${borough?.trim() ?? ""}, NY ${zip ?? ""}`
  void showNeighborhood(district, location, borough?.trim() ?? "", signal)
  void showAddressMarket(el("address-market"), zip, signal)
  el("identity").textContent = `BIN ${bin}`
  if (first.resolution.alias) el("identity").append(" · Approximate building location")
  el("places").replaceChildren()
  el("nearby").replaceChildren()
  map.investigate(location, address, bin)
  city.setServiceOrigin(location)
  el("center").hidden = false
  el("center").onclick = () => map.recenter()
  renderHousing(results[2]!)
  renderLayers(results[0]!, results[1]!)
  const share = el("share") as HTMLButtonElement
  share.disabled = true
  const coverage = el("coverage")
  coverage.replaceChildren()
  for (const [i, result] of results.entries()) {
    const row = document.createElement("p")
    const source = ["NYC 311", "DOHMH inspections", "HPD housing"][i]
    if ("error" in result) row.textContent = `${source}: ${result.error}`
    else {
      const s = result.snapshot
      const times = (s?.files ?? s?.sources ?? [])
        .flatMap((file) => (file.retrievedAt ? [file.retrievedAt.slice(0, 10)] : []))
        .sort()
      row.textContent = `${source} · ${s?.fromInclusive ?? dates.value} until ${s?.toExclusive ?? "2026-12-01"} (exclusive) · ${times.length ? `Retrieved ${times[0]}` : "Retrieval date unavailable"}`
    }
    coverage.append(row)
  }
  renderHousingTrends(el("trends"), origin, signal, snapshots.housing_conditions)
  const [propertyId] = await Promise.all([
    renderProperties(
      el("properties"),
      el("lot-summary"),
      origin,
      signal,
      snapshots.properties,
      development.address,
    ),
    renderNearbyPlaces(
      el("places"),
      map,
      location,
      { origin, period: { fromInclusive: dates.value, toExclusive: "2026-12-01" } },
      snapshots,
      signal,
    ),
  ])
  if (signal.aborted) return
  if (propertyId) snapshots.properties = propertyId
  share.disabled = false
  syncView()
  renderNeighborhood(
    el("nearby"),
    map,
    {
      origin,
      radiusMeters: radius,
      period: { fromInclusive: dates.value, toExclusive: "2026-12-01" },
    },
    enabled,
    snapshots,
    signal,
    syncView,
  )
  return true
}
function search(next: Origin, pins: Record<string, string> = {}) {
  development.close()
  development.address()
  finishWelcome()
  locationRequest++
  if (sidebar.hidden) {
    returnView = map.view()
    if (!Object.keys(pins).length) {
      for (const key of Object.keys(topics) as Topic[]) hidden.add(key)
    }
  }
  main.classList.remove("home")
  sidebar.hidden = false
  origin = next
  field.value = next.address
  showChat(false)
  el("clear").click()
  snapshots = pins
  void explore()
}
document.querySelector("form")!.onsubmit = (e) => {
  e.preventDefault()
  search({ address: normalizeListingAddress(field.value) })
}
dates.onchange = () => {
  city.refresh()
  if (!sidebar.hidden) void explore()
}
for (const b of document.querySelectorAll<HTMLButtonElement>("#radius button")) {
  b.onclick = () => {
    setRadius(parseInt(b.textContent!))
    void explore()
  }
}
window.addEventListener("popstate", () => {
  syncExplorerRoute()
  restore(window.location.hash)
  window.dispatchEvent(new Event("resize"))
})
restore(window.location.hash)
development.refresh()
field.disabled = false
enterMap.disabled = false
