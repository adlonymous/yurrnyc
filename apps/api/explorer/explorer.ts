import * as L from "leaflet"
import {
  createIcons,
  Building2,
  Building,
  Search,
  CalendarDays,
  ArrowRight,
  Layers,
  LocateFixed,
  MessagesSquare,
  X,
} from "lucide"
import { drawBasemap } from "./basemap"
import type { NycAddressPoint } from "../src/nyc-address"
import { answerQuestion, planQuestion, type InvestigationRecord } from "./investigation-agent"

createIcons({
  icons: {
    Building2,
    Building,
    Search,
    CalendarDays,
    ArrowRight,
    Layers,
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
  zoomAnimation: false,
  zoomControl: false,
  maxBounds: [
    [40.44, -74.3],
    [40.96, -73.66],
  ],
}).setView([40.870331, -73.890127], 16)
map.attributionControl.setPrefix("Leaflet · NYC Open Data")
L.control.zoom({ position: "topright" }).addTo(map)
L.control.scale({ imperial: false }).addTo(map)
new ResizeObserver(() => map.invalidateSize()).observe(el("map"))
void drawBasemap(map, el("notice")).catch(() => {
  el("notice").hidden = false
})
const overlays = L.layerGroup().addTo(map)
const topics = {
  noise: ["Noise", "#8050c3"],
  illegal_parking: ["Illegal parking", "#2571c7"],
  sanitation: ["Sanitation", "#00846c"],
  street_conditions: ["Street & sidewalk", "#c44666"],
  rodents: ["Rodent inspections", "#965321"],
} as const
type Topic = keyof typeof topics
type Origin = { address: string; addressPointId?: string; addressVersion?: string }
type Nearby = Extract<InvestigationRecord, { location: unknown }>
type RecordItem = InvestigationRecord
type Page = {
  queryId: string
  query: { area: { origin: Origin }; snapshotId: string }
  resolution: NycAddressPoint
  evidence: RecordItem[]
  nextCursor: string | null
  warnings: string[]
  total: number
  summary: Record<string, number>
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
  if ("inspectedAt" in item) return `${item.inspectedAt.slice(0, 10)} · Rodent inspection`
  if ("createdAt" in item)
    return `${item.createdAt.slice(0, 10)} · ${item.agency} ${item.complaintType} · ${item.status}`
  return `${item.date.slice(0, 10)} · ${item.kind === "problem" ? `${item.major} / ${item.minor} · ${item.code} · ${item.problemStatus}${item.duplicate ? " · Duplicate" : ""}` : `Violation class ${item.violationClass} · ${item.violationStatus} · ${item.currentStatus}`}`
}
function records(title: string, page: Page, items: RecordItem[]) {
  el("heading").textContent = `${title} · ${count(items.length)}`
  const content = el("details")
  content.replaceChildren()
  for (const text of page.warnings) {
    const p = document.createElement("p")
    p.textContent = text
    content.append(p)
  }
  const source = document.createElement("details")
  const label = document.createElement("summary")
  label.textContent = "Pinned investigation query"
  const pre = document.createElement("pre")
  pre.textContent = JSON.stringify(page.query, null, 2)
  source.append(label, pre)
  content.append(source)
  let offset = 0
  const more = button("Show more records", () => {
    more.remove()
    for (const item of items.slice(offset, offset + 50)) {
      const row = document.createElement("div")
      row.textContent = describe(item)
      const id = document.createElement("p")
      id.textContent =
        `ID ${item.sourceId}` +
        ("distanceMeters" in item
          ? ` · ${Math.round(item.distanceMeters)} m away`
          : "complaintId" in item
            ? ` · Complaint ${item.complaintId}`
            : "")
      row.append(id)
      content.append(row)
    }
    offset += 50
    if (offset < items.length) content.append(more)
  })
  more.click()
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
    const stat = document.createElement("div")
    const number = document.createElement("b")
    number.textContent = count(page.summary[key]!)
    stat.append(number, name)
    stats.append(stat)
  }
  target.replaceChildren(
    stats,
    button("View HPD records →", () => records("Building history", page, page.evidence)),
  )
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
    for (const { location, items } of points.values()) {
      const visible = items.filter((i) => !hidden.has(topicOf(i)))
      if (!visible.length) continue
      const popup = document.createElement("div")
      for (const key of new Set(visible.map(topicOf))) {
        const selected = visible.filter((i) => topicOf(i) === key)
        const page = key === "rodents" ? inspections : services
        if ("error" in page) continue
        popup.append(
          button(`${topics[key][0]} · ${selected.length} →`, () =>
            records(topics[key][0], page, selected),
          ),
        )
      }
      L.circleMarker([location.latitude, location.longitude], {
        radius: Math.min(12, 4 + Math.log2(visible.length)),
        weight: 1.5,
        color: "white",
        fillColor: topics[topicOf(visible[0]!)][1],
        fillOpacity: 0.92,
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
    toggle.style.accentColor = color
    toggle.onchange = () => {
      if (toggle.checked) hidden.delete(key)
      else hidden.add(key)
      update()
    }
    const open = button(name, () => records(name, result, items))
    const total = document.createElement("b")
    total.textContent = `${count(items.length)}  ›`
    open.append(total)
    row.append(toggle, open)
    target.append(row)
  }
  update()
}
let snapshots: Record<string, string> = {}
const names = ["service_requests", "rodent_inspections", "housing_conditions"] as const
let active: Result[] = []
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
        ? "Address data unavailable. Set NYC_ADDRESS_DIR and restart the local server after downloading NYC addresses."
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
  const [street, borough] = address
    .toLowerCase()
    .replace(/\b[a-z]/g, (s) => s.toUpperCase())
    .split(",")
  document.querySelector("h1")!.textContent = street!.replace(/Grand Conc$/, "Grand Concourse")
  el("identity").textContent = `${borough?.trim() ?? ""} ${zip}  ·  BIN ${bin}`
  const center = L.latLng(location.latitude, location.longitude)
  const ring = L.circle(center, {
    radius,
    color: "#203653",
    weight: 2,
    dashArray: "6 5",
    fillOpacity: 0.045,
    interactive: false,
  }).addTo(overlays)
  const recenter = () =>
    map.fitBounds(ring.getBounds(), { padding: [22, 22], maxZoom: 18, animate: false })
  el("center").hidden = false
  el("center").onclick = recenter
  recenter()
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
  return true
}
document.querySelector("form")!.onsubmit = (e) => {
  e.preventDefault()
  origin = { address: field.value.trim() }
  showChat(false)
  el("clear").click()
  snapshots = {}
  void explore()
}
dates.onchange = () => void explore()
for (const b of document.querySelectorAll<HTMLButtonElement>("#radius button")) {
  b.onclick = () => {
    setRadius(parseInt(b.textContent!))
    void explore()
  }
}
void explore()
