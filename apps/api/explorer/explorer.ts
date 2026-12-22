import * as L from "leaflet"
import {
  createIcons,
  Search,
  CalendarDays,
  ArrowRight,
  ArrowLeft,
  MapPin,
  LocateFixed,
  MessagesSquare,
  X,
} from "lucide"
import { drawBasemap } from "./basemap"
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
import { setupMapZoom } from "./map-zoom"
import { normalizeListingAddress } from "../src/nyc-address"
import { renderProperties } from "./properties"
import { renderHousingTrends } from "./housing-trends"
import { neighborhoodLayers, type NeighborhoodLayer } from "../src/neighborhood-layers"
import { renderNeighborhood } from "./neighborhood"

createIcons({
  icons: {
    Search,
    CalendarDays,
    ArrowRight,
    ArrowLeft,
    MapPin,
    LocateFixed,
    X,
    MessagesSquare,
  },
})
const el = (id: string) => document.getElementById(id)!
const field = document.querySelector("input")!
const dates = document.querySelector("select")!
const dialog = document.querySelector("dialog")!
el("close").onclick = () => dialog.close()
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
}).setView([40.870331, -73.890127], 16)
map.attributionControl.setPrefix(
  '<a href="/leaflet-license.txt" target="_blank" rel="noreferrer">Leaflet</a> · <button id="credits">NYC Open Data · Sources & changes</button>',
)
el("map").addEventListener(
  "click",
  (event) => {
    if (!(event.target instanceof Element) || event.target.id !== "credits") return
    showChat(false)
    const details = el("sources") as HTMLDetailsElement
    details.open = true
    details.querySelector("summary")!.focus()
    details.scrollIntoView({ block: "nearest" })
  },
  true,
)
L.control.zoom({ position: "topright" }).addTo(map)
setupMapZoom(map)
L.control.scale({ imperial: false }).addTo(map)
new ResizeObserver(() => map.invalidateSize()).observe(el("map"))
const buildingChoices = setupDiscovery(field, ({ address, addressVersion, addressPointId }) =>
  search({ address, addressVersion, addressPointId }),
)
void drawBasemap(map, el("notice"), (bin, at) => {
  const content = document.createElement("div")
  content.className = "building-choices"
  map.openPopup(content, at, { minWidth: Math.min(245, map.getSize().x - 66) })
  void buildingChoices(bin, origin.addressVersion, content)
}).catch(() => {
  el("notice").hidden = false
})
const overlays = L.layerGroup().addTo(map)
const topics = {
  noise: ["Noise", "#8635ad", "N"],
  illegal_parking: ["Illegal parking", "#0057b8", "P"],
  sanitation: ["Sanitation", "#007847", "S"],
  street_conditions: ["Street & sidewalk", "#d52822", "T"],
  rodents: ["Rodent inspections", "#965122", "R"],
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
  const note = document.createElement("p")
  note.textContent = hpd
    ? `Problems use receipt dates and violations use inspection dates. Open status reflects extraction time. One complaint can include several problems.`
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
  const chart = activityChart(months, series, (key) => filter(key === month ? "" : key))
  sort.onchange = () => filter(month)
  const list = document.createElement("div")
  list.className = "record-list"
  const instruction = document.createElement("p")
  instruction.className = "chart-label"
  instruction.textContent = "Select a month to filter these records"
  content.append(note)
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
  content.append(source, list)
  let offset = 0
  let rows: RecordItem[] = []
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
    offset = 0
    list.replaceChildren()
    if (!rows.length) list.textContent = "No matching records for this period."
    more.click()
  }
  const more = button("Show more records", () => {
    more.remove()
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
      if ("location" in item) {
        const locate = button("Show on map", () => {
          dialog.close()
          const position = L.latLng(item.location.latitude, item.location.longitude)
          map.setView(position, 18, { animate: false })
          const info = document.createElement("div")
          info.textContent = `${describe(item)} · ${evidenceDate(item)} · ID ${item.sourceId}`
          L.popup().setLatLng(position).setContent(info).openOn(map)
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
  async function post(payload: object) {
    const response = await fetch("/v1/investigations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    })
    return (await response.json()) as Result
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
  el("all-hpd").hidden = "error" in page
  if ("error" in page) {
    target.textContent = page.error
    return
  }
  const stats = document.createElement("div")
  stats.className = "stats"
  for (const [key, name] of Object.entries({
    complaints: "Complaints",
    violations: "Violations",
    openViolations: "Marked open",
  })) {
    const subset = page.evidence.filter(
      (item) =>
        "kind" in item &&
        (key === "complaints"
          ? item.kind === "problem"
          : item.kind === "violation" &&
            (key !== "openViolations" || item.violationStatus === "Open")),
    )
    const stat = button("", () =>
      records(
        key === "complaints"
          ? "Complaint problems"
          : key === "openViolations"
            ? "Violations marked open"
            : "Violations",
        page,
        subset,
      ),
    )
    const number = document.createElement("b")
    number.textContent = count(page.summary[key]!)
    stat.append(number, name)
    stats.append(stat)
  }
  el("all-hpd").onclick = () => records("All building records", page, page.evidence)
  const conditions = document.createElement("div")
  conditions.className = "conditions"
  for (const [key, name] of Object.entries({
    heat: "Heat",
    hotWater: "Hot water",
    mold: "Mold",
    pests: "Pests",
  }) as [keyof ReturnType<typeof summarizeHousing>["reportedProblems"], string][]) {
    const reports = page.evidence.filter(
      (item) => "kind" in item && summarizeHousing([item]).reportedProblems[key] > 0,
    )
    const topic = button(name, () => records(`${name} reports`, page, reports))
    const value = document.createElement("b")
    value.textContent = count(reports.length)
    topic.append(value)
    conditions.append(topic)
  }
  const caption = document.createElement("p")
  caption.textContent = "Reported problems · duplicate flags excluded"
  target.replaceChildren(stats, caption, conditions)
}
function renderLayers(services: Result, inspections: Result) {
  const target = el("layers")
  target.replaceChildren()
  const points = new Map<string, { location: Nearby["location"]; items: Nearby[] }>()
  for (const result of [services, inspections]) {
    if ("error" in result) {
      target.append(
        document.createTextNode(`${result === services ? "311" : "Inspections"}: ${result.error} `),
      )
      continue
    }
    for (const item of result.evidence) {
      if (!("location" in item)) continue
      const { latitude, longitude } = item.location
      const key = `${latitude},${longitude}`
      if (!points.has(key)) points.set(key, { location: item.location, items: [] })
      points.get(key)!.items.push(item)
    }
  }
  const markers = L.layerGroup().addTo(overlays)
  const topicOf = (item: Nearby) => ("topic" in item ? item.topic : "rodents")
  function update() {
    markers.clearLayers()
    el("visibility").textContent = target.querySelector("input:checked") ? "Hide all" : "Show all"
    for (const { location, items } of points.values()) {
      const visible = items.filter((i) => !hidden.has(topicOf(i)))
      if (!visible.length) continue
      const popup = document.createElement("div")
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
      const frequencies = new Map<Topic, number>()
      for (const item of visible)
        frequencies.set(topicOf(item), (frequencies.get(topicOf(item)) ?? 0) + 1)
      const dominant = [...frequencies].sort((a, b) => b[1] - a[1])[0]![0]
      L.circleMarker([location.latitude, location.longitude], {
        radius: Math.min(11, 3.8 + Math.log2(visible.length)),
        weight: 1.5,
        color: "white",
        fillColor: topics[dominant][1],
        fillOpacity: 1,
      })
        .bindPopup(popup)
        .addTo(markers)
    }
  }
  for (const key of Object.keys(topics) as Topic[]) {
    const result = key === "rodents" ? inspections : services
    if ("error" in result) continue
    const [name, color] = topics[key]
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
    open.append(activityChart(monthlyEvidence(items, result.query.period), color), total)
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
}
let snapshots: Record<string, string> = {}
const names = ["service_requests", "rodent_inspections", "housing_conditions"] as const
let active: Result[] = []
const enabled = new Set<NeighborhoodLayer>()
const shortlist = setupShortlist(el("shortlist"), restore)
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
  const params = new URLSearchParams(hash.slice(1))
  const address = params.get("address"),
    addressVersion = params.get("version"),
    addressPointId = params.get("point"),
    date = params.get("date"),
    meters = Number(params.get("radius"))
  const pins: Record<string, string> = {}
  const valid = (id: string | null) => !!id && /^[a-f0-9]{64}$/.test(id)
  for (const key of [...names, ...neighborhoodLayers, "properties"]) {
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
    el("status").textContent =
      "This investigation link is incomplete. Search for an address to start again."
    return
  }
  dates.value = date
  setRadius(meters)
  hidden.clear()
  enabled.clear()
  for (const key of Object.keys(topics) as Topic[])
    if (params.get("hidden")?.split(",").includes(key)) hidden.add(key)
  for (const key of neighborhoodLayers)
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
  request.abort()
  request = new AbortController()
  const { signal } = request
  const status = el("status")
  active = []
  shortlist.update(null)
  map.fire("buildingchange", { bin: "" })
  map.closePopup()
  question.disabled = true
  el("context").textContent = ""
  status.textContent = "Loading records…"
  el("panel").hidden = true
  overlays.clearLayers()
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
          `${candidate.address} · BIN ${candidate.bin} · Entrance ${candidate.addressPointId}`,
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
  map.fire("buildingchange", { bin })
  rememberAddress({
    address,
    bin,
    addressVersion: origin.addressVersion!,
    addressPointId: origin.addressPointId!,
  })
  const [street, borough] = address
    .toLowerCase()
    .replace(/\b[a-z]/g, (s) => s.toUpperCase())
    .split(",")
  document.querySelector("h1")!.textContent = street!.replace(/Grand Conc$/, "Grand Concourse")
  el("identity").textContent = `${borough?.trim() ?? ""} ${zip}  ·  BIN ${bin}`
  const center = L.latLng(location.latitude, location.longitude)
  const ring = L.circle(center, {
    radius,
    color: "#111",
    weight: 2,
    dashArray: "8 5",
    fillOpacity: 0.025,
    interactive: false,
  }).addTo(overlays)
  const recenter = () =>
    map.fitBounds(ring.getBounds(), { padding: [22, 22], maxZoom: 18, animate: false })
  el("center").hidden = false
  el("center").onclick = () => {
    map.closePopup()
    recenter()
  }
  recenter()
  L.marker([ring.getBounds().getNorth(), center.lng], {
    icon: L.divIcon({
      className: "radius-label",
      html: `${radius} m`,
      iconSize: [56, 23],
      iconAnchor: [28, 12],
    }),
    interactive: false,
    keyboard: false,
    zIndexOffset: -1000,
  }).addTo(overlays)
  const tooltip = document.createElement("span")
  tooltip.textContent = address
  L.marker(center, {
    title: address,
    icon: L.divIcon({ className: "pin", iconSize: [34, 34], iconAnchor: [17, 36] }),
  })
    .addTo(overlays)
    .bindTooltip(tooltip)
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
  const propertyId = await renderProperties(el("properties"), origin, signal, snapshots.properties)
  if (signal.aborted) return
  if (propertyId) snapshots.properties = propertyId
  share.disabled = false
  syncView()
  renderNeighborhood(
    el("nearby"),
    map,
    overlays,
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
dates.onchange = () => void explore()
for (const b of document.querySelectorAll<HTMLButtonElement>("#radius button")) {
  b.onclick = () => {
    setRadius(parseInt(b.textContent!))
    void explore()
  }
}
window.addEventListener("hashchange", () => restore(window.location.hash))
if (window.location.hash) restore(window.location.hash)
else void explore()
