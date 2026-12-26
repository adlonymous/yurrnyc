import type { InvestigationMap } from "./investigation-map"
import { parkingLine } from "./transport"
import { appendParkingSign } from "./curb-details"
import { registerStop } from "./route-overlay"
import { mapLayers as labels } from "../src/map-layers"
import {
  neighborhoodLayers,
  type NeighborhoodLayer,
  type NeighborhoodManifest,
  type NeighborhoodRecord,
} from "../src/neighborhood-layers"

type NeighborhoodQuery = {
  origin: { address: string }
  radiusMeters: number
  period: { fromInclusive: string; toExclusive: string }
}
type NearbyItem = NeighborhoodRecord & { distanceMeters: number }
type LayerPage = {
  queryId: string
  query: { snapshotId: string }
  manifest: NeighborhoodManifest
  total: number
  evidence: NearbyItem[]
  nextCursor: string | null
}
function text(tag: string, value: string) {
  const element = document.createElement(tag)
  element.textContent = value
  return element
}
/** Fetch selected layers only. A pinned but unavailable inventory must never appear as zero. */
export function renderNeighborhood(
  target: HTMLElement,
  map: InvestigationMap,
  query: NeighborhoodQuery,
  enabled: Set<NeighborhoodLayer>,
  pins: Record<string, string>,
  signal: AbortSignal,
  sync: () => void,
) {
  target.replaceChildren()
  for (const layer of neighborhoodLayers) {
    const [name, color, letter] = labels[layer]
    const group = map.group(layer)
    const section = document.createElement("details")
    const heading = document.createElement("summary")
    const bullet = text("span", letter)
    bullet.className = "bullet"
    bullet.setAttribute("aria-hidden", "true")
    bullet.style.setProperty("--route", color)
    const total = text("b", "+")
    heading.append(bullet, name, total)
    const content = document.createElement("div")
    section.append(heading, content)
    target.append(section)
    let generation = 0
    section.ontoggle = async () => {
      const current = ++generation
      group.clear()
      if (!section.open) {
        enabled.delete(layer)
        total.textContent = "+"
        sync()
        return
      }
      total.textContent = "…"
      content.textContent = "Loading records…"
      try {
        const page = async (cursor?: string) => {
          const response = await fetch("/v1/neighborhood", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...query, layer, snapshotId: pins[layer], cursor }),
            signal,
          })
          if (!response.ok) throw new Error("Layer unavailable")
          return (await response.json()) as LayerPage
        }
        const first = await page()
        if (signal.aborted || current !== generation) return
        pins[layer] = first.query.snapshotId
        enabled.add(layer)
        sync()
        const { manifest } = first
        const { fromInclusive, toExclusive } = manifest
        const noCoverage =
          fromInclusive &&
          toExclusive &&
          (fromInclusive >= query.period.toExclusive || toExclusive <= query.period.fromInclusive)
        total.textContent = noCoverage ? "—" : first.total.toLocaleString("en-US")
        const info =
          fromInclusive && toExclusive
            ? `Records from ${fromInclusive} until ${toExclusive} (exclusive). ${noCoverage ? "No coverage for the selected dates." : fromInclusive > query.period.fromInclusive || toExclusive < query.period.toExclusive ? "Partial coverage for these dates." : ""}`
            : "Inventory at retrieval. Date filter does not apply."
        content.replaceChildren(
          text("p", `${info} Distances are straight-line. ${manifest.limitations.join(" ")}`),
        )
        if (layer === "transit")
          content.prepend(
            text(
              "p",
              "August 2024 snapshot; F/M service update only in December 2025. Entrances and service may have changed.",
            ),
          )
        if (layer === "incidents")
          content.prepend(
            text(
              "p",
              "Reported complaints · approximate locations · subject to revision. Some points may represent station houses.",
            ),
          )
        const credit = text("p", `Retrieved ${manifest.retrievedAt.slice(0, 10)}`)
        for (const source of manifest.sources) {
          const link = document.createElement("a")
          link.href =
            source.id === "osm-new-york" ? "https://www.openstreetmap.org/copyright" : source.url
          link.rel = "noreferrer"
          link.target = "_blank"
          link.textContent = source.attribution
          credit.append(" · ", link)
        }
        content.append(credit)
        if (layer === "amenities") {
          const license = document.createElement("a")
          license.href = "https://opendatacommons.org/licenses/odbl/1-0/"
          license.textContent = "ODbL 1.0"
          license.target = "_blank"
          license.rel = "noreferrer"
          const download = document.createElement("a")
          download.href = `/v1/amenities/${first.query.snapshotId}.ndjson`
          download.textContent = "Download this release"
          download.download = ""
          credit.append(" · Data via Geofabrik · ", license, " · ", download)
        }
        const list = document.createElement("div")
        list.className = "nearby-list"
        const filter = document.createElement("input")
        filter.type = "search"
        filter.placeholder =
          layer === "parking"
            ? "Find signs, e.g. street cleaning"
            : layer === "recreation"
              ? "Find parks, courts or sports"
              : `Filter ${name.toLowerCase()}`
        filter.setAttribute("aria-label", `Filter loaded ${name.toLowerCase()}`)
        const feedback = text("p", "")
        feedback.setAttribute("role", "status")
        function filterList() {
          const value = filter.value.trim().toLowerCase()
          const buttons = list.querySelectorAll("button")
          let matches = 0
          for (const row of buttons) {
            row.hidden = !row.textContent?.toLowerCase().includes(value)
            if (!row.hidden) matches++
          }
          feedback.textContent = value
            ? `${matches} matching rows of ${buttons.length} loaded. Map shows all loaded records.`
            : ""
        }
        filter.oninput = filterList
        if (first.total > 1) content.append(filter, feedback)
        content.append(list)
        const items: NearbyItem[] = []
        const markers = new Map<string, HTMLElement>()
        function append(rows: NearbyItem[]) {
          for (const item of rows) {
            items.push(item)
            const key = `${item.latitude},${item.longitude}`
            let point = markers.get(key)
            if (!point) {
              const popup = document.createElement("div")
              popup.className = "building-choices"
              if (layer === "parking") {
                void parkingLine(item, item.sourceId)
                  .then((line) => {
                    if (line && !signal.aborted && current === generation)
                      group.add({ at: item, popup, color, line, radius: 0, weight: 4 })
                  })
                  .catch(() => {
                    if (current === generation)
                      feedback.textContent =
                        "Some sign lines are unavailable. Select a record to locate it."
                  })
              } else group.add({ at: item, popup, color, radius: 7, weight: 2 })
              point = popup
              markers.set(key, point)
            }
            if (layer === "transit") registerStop(point, layer, item.sourceId, item.detail)
            const row = document.createElement("button")
            const title = text(
              "b",
              `${item.title} · ${layer === "incidents" ? "Approximate location" : `${layer === "roadwork" ? "≈ " : ""}${Math.round(item.distanceMeters)} m`}`,
            )
            const detail = text(
              "span",
              `${item.date ? item.date + " · " : ""}${item.detail} · ${item.source} #${item.sourceId}`,
            )
            if (layer === "parking")
              appendParkingSign(point, `${item.title} · ${item.detail}`, item.sourceId)
            else point.append(title.cloneNode(true), text("p", detail.textContent!))
            row.append(title, detail)
            row.onclick = () => {
              map.locate(item, point)
              if (matchMedia("(max-width:780px)").matches)
                document.getElementById("map")!.scrollIntoView({ block: "center" })
            }
            list.append(row)
          }
        }
        append(first.evidence)
        let cursor = first.nextCursor
        if (cursor) {
          const more = document.createElement("button")
          more.textContent = `Show more · ${items.length} of ${first.total}`
          more.onclick = async () => {
            if (!cursor) return
            more.disabled = true
            try {
              const next = await page(cursor)
              if (signal.aborted || current !== generation) return
              if (next.queryId !== first.queryId) throw new Error("Layer changed")
              append(next.evidence)
              filterList()
              cursor = next.nextCursor
              more.textContent = `Show more · ${items.length} of ${first.total}`
              if (!cursor) more.remove()
            } catch {
              more.textContent = "Couldn’t load records. Retry"
            } finally {
              more.disabled = false
            }
          }
          content.append(more)
        }
      } catch {
        if (signal.aborted || current !== generation) return
        total.textContent = "—"
        content.textContent = "Records unavailable for this release. Close and reopen to retry."
      }
    }
    section.open = enabled.has(layer)
  }
}
