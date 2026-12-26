import {
  createElement,
  TrainFront,
  Bus,
  ShoppingBasket,
  WashingMachine,
  Pill,
  ChevronRight,
} from "lucide"
import type { InvestigationMap, Position } from "./investigation-map"
import { distanceMeters } from "@yurrnyc/geospatial/distance"
import { busStops, transportCatalog, transitStopPopup } from "./transport"
import { mapLayers } from "../src/map-layers"
import { subwayColor, registerStop } from "./route-overlay"
import type { NeighborhoodRecord } from "../src/neighborhood-layers"

type Place = NeighborhoodRecord & { distanceMeters: number }
type Page = {
  queryId: string
  query: { snapshotId: string }
  evidence: Place[]
  nextCursor: string | null
  total: number
  manifest: { retrievedAt: string }
}
const categories = [
  ["Subway", TrainFront, /./],
  ["Groceries", ShoppingBasket, /^Grocery\b/],
  ["Nearby laundry", WashingMachine, /^Laundry\b|^Laundromat\b/],
  ["Pharmacies", Pill, /^Pharmacy\b/],
  ["Bus stops", Bus, /./],
] as const
function text(tag: string, value: string) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}
function placeRow(item: Place, subway: boolean, expanded: boolean) {
  const row = document.createElement(expanded ? "button" : "div")
  row.className = "place-row"
  const name = text("span", item.title)
  if (subway) {
    const routes = item.detail.split(" · ")[1]?.split(" ") ?? []
    for (const route of routes.filter(Boolean)) {
      const badge = text("i", route)
      badge.style.background = subwayColor(route)
      if (/^[BDFMNQRWGL]$/.test(route)) badge.style.color = "#111"
      row.append(badge)
    }
  }
  row.append(name, text("b", `${Math.round(item.distanceMeters)} m`))
  if (expanded) row.append(text("small", `${item.detail} · ${item.source} #${item.sourceId}`))
  return row
}

/** Use a fixed 500 m inventory even when a smaller neighborhood reporting radius is selected. */
export async function renderNearbyPlaces(
  target: HTMLElement,
  map: InvestigationMap,
  location: Position,
  query: { origin: { address: string }; period: { fromInclusive: string; toExclusive: string } },
  pins: Record<string, string>,
  signal: AbortSignal,
) {
  const sections = categories.map(([label, icon]) => {
    const section = document.createElement("details")
    const heading = document.createElement("summary")
    const title = text("strong", label)
    title.prepend(createElement(icon))
    title.append(createElement(ChevronRight))
    heading.append(title, text("p", "Loading places…"))
    section.append(heading)
    return section
  })
  target.replaceChildren(sections[0]!, sections[4]!, ...sections.slice(1, 4))
  await Promise.all(
    (["transit", "amenities", "bus"] as const).map(async (layer) => {
      const subway = layer === "transit"
      const bus = layer === "bus"
      const indices = subway ? [0] : bus ? [4] : [1, 2, 3]
      const items: Place[] = []
      let first: Page | undefined
      let sourceNote = ""
      try {
        if (bus) {
          const [stops, inventory] = await Promise.all([busStops(), transportCatalog()])
          if (signal.aborted) return
          if (pins.bus && pins.bus !== inventory.bus.snapshot)
            throw new Error("Bus stop snapshot unavailable")
          for (const [latitude, longitude, , description, id] of stops) {
            if (
              Math.abs(latitude - location.latitude) > 0.005 ||
              Math.abs(longitude - location.longitude) > 0.0061
            )
              continue
            const meters = distanceMeters({
              origin: location,
              destination: { latitude, longitude },
            })
            if (meters > 500) continue
            const [title, detail] = description.split(" · ")
            items.push({
              latitude,
              longitude,
              title: title!,
              detail: detail!,
              source: "MTA",
              sourceId: id.split(" · ")[1]!,
              distanceMeters: meters,
            })
          }
          items.sort((a, b) => a.distanceMeters - b.distanceMeters)
          sourceNote = inventory.bus.note
          pins.bus = inventory.bus.snapshot
        } else {
          let cursor: string | null = null
          do {
            const response = await fetch("/v1/neighborhood", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal,
              body: JSON.stringify({
                ...query,
                radiusMeters: 500,
                layer,
                snapshotId: first?.query.snapshotId ?? pins[layer],
                cursor: cursor ?? undefined,
              }),
            })
            if (!response.ok) throw new Error("Nearby inventory unavailable")
            const page: Page = await response.json()
            first ??= page
            if (page.queryId !== first.queryId || (!page.evidence.length && page.nextCursor))
              throw new Error("Nearby inventory changed")
            items.push(...page.evidence)
            cursor = page.nextCursor
          } while (cursor)
          if (items.length !== first.total) throw new Error("Incomplete nearby inventory")
          if (signal.aborted) return
          pins[layer] = first.query.snapshotId
          sourceNote = `Retrieved ${first.manifest.retrievedAt.slice(0, 10)}.`
        }
      } catch {
        if (!signal.aborted)
          for (const index of indices)
            sections[index]!.querySelector("p")!.textContent =
              "Records unavailable. Search again to retry."
        return
      }
      if (signal.aborted) return
      for (const index of indices) {
        const section = sections[index]!
        const heading = section.querySelector("summary")!
        const [label, , pattern] = categories[index]!
        const matches = items.filter((item) => subway || pattern.test(item.detail))
        const seen = new Set<string>()
        heading.querySelector("p")!.remove()
        for (const item of matches) {
          const key = subway ? item.sourceId.split(":")[0]! : item.sourceId
          if (seen.has(key)) continue
          seen.add(key)
          heading.append(placeRow(item, subway, false))
          if (seen.size === 2) break
        }
        if (!matches.length) heading.append(text("p", "No mapped results within 500 m"))
        const list = document.createElement("div")
        list.className = "place-results"
        const note = bus
          ? ""
          : subway
            ? "MTA entrances (2024). Service may have changed."
            : index === 1
              ? "Includes convenience stores and produce shops."
              : index === 2
                ? "Nearby businesses only. Self-service may be unavailable."
                : "Mapped pharmacies."
        list.append(
          text(
            "p",
            `${note} ${sourceNote}${matches.length ? " Select a place to locate it." : ""}`,
          ),
        )
        const group = map.group(bus ? "nearby-bus" : `places-${label}`)
        section.append(list)
        function updatePlaces() {
          if (signal.aborted) return
          group.clear()
          list.querySelectorAll("button").forEach((node) => node.remove())
          if (!section.open) return
          for (const item of matches) {
            const label = `${item.title} · ${item.detail}`
            const popup = bus
              ? transitStopPopup("bus", [
                  [item.latitude, item.longitude, "", label, `2ucp-7wg5 · ${item.sourceId}`],
                ])
              : text("div", label)
            if (layer === "transit") registerStop(popup, layer, item.sourceId, item.detail)
            group.add({
              at: item,
              popup,
              color: bus ? mapLayers.bus[1] : subway ? "#0055aa" : "#007847",
              weight: 2,
              radius: 7,
            })
            const row = placeRow(item, subway, true)
            row.onclick = () => {
              map.locate(item, popup)
              if (matchMedia("(max-width:780px)").matches)
                document.getElementById("map")!.scrollIntoView({ block: "center" })
            }
            list.append(row)
          }
        }
        section.ontoggle = updatePlaces
        if (section.open) updatePlaces()
      }
    }),
  )
}
