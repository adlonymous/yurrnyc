import { distanceMeters } from "@yurrnyc/geospatial/distance"
import type { MapLayer } from "../src/map-layers"
import {
  serviceLayers,
  type ServiceInventory,
  type ServiceLayer,
  type ServiceLocation,
} from "../src/service-locations"
import type { InvestigationMap, Position } from "./investigation-map"

const ids = Object.keys(serviceLayers) as ServiceLayer[]
let pending: Promise<ServiceInventory> | undefined
function inventory() {
  return (pending ??= fetch("/nyc/services.json")
    .then(async (response) => {
      if (!response.ok) throw new Error("Service inventory unavailable")
      return (await response.json()) as ServiceInventory
    })
    .catch((error) => {
      pending = undefined
      throw error
    }))
}
function text(tag: string, value: string) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}
function link(label: string, url: string) {
  const a = document.createElement("a")
  a.href = url
  a.textContent = label
  a.target = "_blank"
  a.rel = "noreferrer"
  return a
}
type Entry = { layer: ServiceLayer; site: ServiceLocation }
function popup(entries: Entry[], data: ServiceInventory, origin?: Position) {
  const box = document.createElement("div")
  box.className = "city-popup service-popup"
  for (const { site, layer } of entries) {
    const row = document.createElement("div")
    const source = data.sources[layer === "firehouses" ? 0 : 2]!
    row.append(text("b", site.name), text("div", site.kind), text("div", site.address))
    if (origin)
      row.append(
        text(
          "div",
          `${Math.round(distanceMeters({ origin, destination: site })).toLocaleString("en-US")} m straight-line from selected address`,
        ),
      )
    if (site.phone) {
      const number = site.phone.replace(/\D/g, "")
      if (number.length === 10)
        row.append(link(number.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3"), `tel:${number}`))
    }
    if (site.emergency)
      row.append(
        text(
          "div",
          "Emergency department listed. Facility location only; entrance and availability unverified.",
        ),
        link("NYS certification", data.sources[3]!.url),
      )
    else if (layer === "hospitals")
      row.append(text("div", "No emergency department listed in this dataset."))
    const credit = text("div", `${site.coordinateSource} · ${data.retrieved.slice(0, 10)}`)
    credit.append(
      document.createElement("br"),
      link(site.page ? "NYPD precinct" : source.name, site.page ?? source.url),
    )
    if (layer !== "precincts" && layer !== "firehouses") credit.append(` · ID ${site.id}`)
    row.append(credit)
    box.append(row)
  }
  return box
}

/** Keep nearby facilities individually inspectable, including co-located clinics. */
export function setupServiceLocations(map: InvestigationMap, selected: Set<MapLayer>) {
  const group = map.group("city:services")
  const status = document.getElementById("service-status")!
  let revision = 0
  let visible = false
  let origin: Position | undefined
  async function update() {
    const current = ++revision
    if (visible) group.clear()
    visible = false
    status.textContent = ""
    const enabled = ids.filter((id) => selected.has(id))
    if (!enabled.length) return
    const data = await inventory().catch(() => undefined)
    if (current !== revision) return
    if (!data) {
      status.textContent = "Service locations unavailable. Try again."
      return
    }
    const { north, south, west, east, zoom } = map.view()
    const buckets = new Map<string, Entry[]>()
    for (const layer of enabled) {
      for (const site of data.layers[layer]) {
        if (
          site.latitude > north ||
          site.latitude < south ||
          site.longitude < west ||
          site.longitude > east
        )
          continue
        const { x, y } = map.screenPoint(site)
        const key = `${Math.floor(x / 20)}:${Math.floor(y / 20)}`
        const entries = buckets.get(key) ?? []
        entries.push({ layer, site })
        buckets.set(key, entries)
      }
    }
    visible = buckets.size > 0
    for (const entries of buckets.values()) {
      const { site, layer } = entries[0]!
      const multiple = entries.length > 1
      group.add({
        at: site,
        color: entries.some((e) => e.layer !== layer) ? "#111" : serviceLayers[layer][1],
        weight: 2,
        radius: multiple ? 12 : zoom < 14 ? 6 : 9,
        ...(multiple ? { count: entries.length } : {}),
        popup: () => popup(entries, data, origin),
      })
    }
  }
  map.onMove(update)
  return {
    update,
    setOrigin(value?: Position) {
      origin = value
    },
  }
}

/** Attribute the local inventory, including records omitted for lack of a usable point. */
export async function serviceSources(target: HTMLElement) {
  const data = await inventory().catch(() => undefined)
  target.append(text("h3", "Emergency services and healthcare"))
  if (!data) {
    target.append(text("p", "Facility inventory unavailable."))
    return
  }
  for (const layer of ids)
    target.append(
      text(
        "div",
        `${serviceLayers[layer][0]}: ${data.layers[layer].length} mapped, ${data.excluded[layer]} unmapped`,
      ),
    )
  for (const source of data.sources)
    target.append(link(source.name, source.url), document.createElement("br"))
  target.append(text("p", `Retrieved ${data.retrieved.slice(0, 10)}. Snapshot ${data.snapshot}`))
}
