import type { InvestigationMap, MapEvidence } from "./investigation-map"
import type { InspectionResult } from "../src/inspection-grid"
import { tilesPerDegree } from "../src/map-layers"

type Visit = [date: string, result: InspectionResult, id: string]
type Lot = [
  bbl: string,
  bounds: [number, number, number, number],
  polygons: NonNullable<MapEvidence["lots"]>,
  visits: Visit[],
]
type Catalog = { snapshot: string; tiles: Record<string, string> }
const colors = {
  "Rat activity": "#c02735",
  Passed: "#008354",
  "Treatment or monitoring": "#ec7900",
  "Other failure": "#606874",
}
/** A treatment is neither a pass nor a finding of active rats. */
export function inspectionColor(result: InspectionResult) {
  if (result === "Passed") return colors.Passed
  if (result === "Failed for Other Reason") return colors["Other failure"]
  if (result.startsWith("Failed for Rat Activity")) return colors["Rat activity"]
  return colors["Treatment or monitoring"]
}

export function inspectionSource(id: string) {
  const url = new URL("https://data.cityofnewyork.us/resource/p937-wjvj.json")
  url.searchParams.set("$where", `:id='${id.replaceAll("'", "''")}'`)
  return url.href
}

function visitHistory(bbl: string, visits: Visit[]) {
  const box = document.createElement("div")
  box.className = "city-popup station-popup inspection-history"
  const head = document.createElement("div")
  head.className = "station-head"
  head.textContent = "Rodent inspections"
  const summary = document.createElement("div")
  summary.className = "inspection-summary"
  summary.textContent = `Tax lot ${bbl} · ${visits.length} ${visits.length === 1 ? "visit" : "visits"}`
  box.append(head, summary)
  for (const [date, result, id] of visits) {
    const row = document.createElement("div")
    row.className = "inspection-visit"
    const link = document.createElement("a")
    link.textContent = date.slice(0, 10) + " ↗"
    link.title = `NYC Health · ${id}`
    link.target = "_blank"
    link.rel = "noreferrer"
    link.href = inspectionSource(id)
    const label = document.createElement("span")
    label.style.setProperty("--result", inspectionColor(result))
    label.textContent = result
    row.append(label, link)
    box.append(row)
  }
  const foot = document.createElement("div")
  foot.className = "station-foot"
  foot.append("Past visits don’t establish current conditions.")
  const lot = document.createElement("a")
  lot.href = `https://data.cityofnewyork.us/resource/i38t-6if2.json?bbl=${bbl}`
  lot.target = "_blank"
  lot.rel = "noreferrer"
  lot.textContent = "NYC Finance · Lot boundary ↗"
  foot.append(lot)
  box.append(foot)
  return box
}

const root = "/nyc/rodent-lots"
let catalog: Catalog | undefined
const cache = new Map<string, Lot[]>()
async function loadLots(
  {
    north,
    south,
    east,
    west,
  }: Pick<ReturnType<InvestigationMap["view"]>, "north" | "south" | "east" | "west">,
  signal: AbortSignal,
) {
  if (!catalog) {
    const response = await fetch(`${root}/index.json`, { signal })
    if (!response.ok) throw new Error("Inspection lot catalog unavailable")
    catalog = (await response.json()) as Catalog
  }
  const keys = Object.keys(catalog.tiles).filter((key) => {
    const [y, x] = key.split("_").map(Number)
    return (
      y! >= Math.floor(south * tilesPerDegree) &&
      y! <= north * tilesPerDegree &&
      x! >= Math.floor(west * tilesPerDegree) &&
      x! <= east * tilesPerDegree
    )
  })
  const pages = await Promise.all(
    keys.map(async (key) => {
      const cached = cache.get(key)
      if (cached) return cached
      const response = await fetch(`${root}/${key}.bin`, { signal })
      if (!response.ok || !response.body) throw new Error("Inspection lot tile unavailable")
      const lots = (await new Response(
        response.body.pipeThrough(new DecompressionStream("gzip")),
      ).json()) as Lot[]
      signal.throwIfAborted()
      if (cache.size >= 16) cache.delete(cache.keys().next().value!)
      cache.set(key, lots)
      return lots
    }),
  )
  return pages
}

/** Filter nearby investigations by their exact visit IDs, never by proximity to a lot. */
export function setupRodentLots(
  map: InvestigationMap,
  dates: HTMLSelectElement,
  citywide: () => boolean,
) {
  const group = map.group("city:rodent-lots")
  const status = document.getElementById("inspection-status")!
  let nearby: { ids: Set<string>; snapshot: string } | undefined
  let controller: AbortController | undefined
  let previous = ""
  async function update() {
    const view = map.view()
    const start = dates.value
    const scope = citywide() ? undefined : nearby
    const key =
      citywide() || scope
        ? [start, !!scope, view.zoom, view.north, view.south, view.east, view.west].join(":")
        : ""
    if (previous === key) return
    if (!key || view.zoom < 15 || !previous.startsWith(`${start}:${!!scope}:`)) {
      map.closeInspectionHistory()
    }
    previous = key
    controller?.abort()
    group.clear()
    status.replaceChildren()
    if (!key) return
    if (view.zoom < 15) {
      status.textContent = "Zoom in to see rodent inspections by tax lot"
      return
    }
    const { signal } = (controller = new AbortController())
    try {
      const pages = await loadLots(view, signal)
      signal.throwIfAborted()
      if (scope && scope.snapshot !== catalog?.snapshot)
        throw new Error("Inspection snapshot mismatch")
      const seen = new Set<string>()
      for (const page of pages)
        for (const [bbl, [w, s, e, n], lots, history] of page) {
          if (seen.has(bbl) || w > view.east || e < view.west || s > view.north || n < view.south)
            continue
          seen.add(bbl)
          const visits = history.filter(
            ([date, , id]) => date >= start && (!scope || scope.ids.has(id)),
          )
          if (!visits.length) continue
          group.add({
            at: { latitude: (s + n) / 2, longitude: (w + e) / 2 },
            lots,
            color: inspectionColor(visits[0]![1]),
            radius: 0,
            weight: 1,
            popup: () => visitHistory(bbl, visits),
          })
        }
      const title = document.createElement("b")
      title.textContent = "Latest visit by tax lot"
      status.append(title)
      for (const [label, color] of Object.entries(colors)) {
        const entry = document.createElement("span")
        entry.style.setProperty("--result", color)
        entry.textContent = label
        status.append(entry)
      }
    } catch {
      if (!signal.aborted) {
        previous = "retry"
        status.textContent = "Inspection lot boundaries unavailable."
      }
    }
  }
  map.onMove(update)
  return {
    update,
    setNearby(value?: typeof nearby) {
      nearby = value
      if (!citywide()) {
        previous = "reset"
        void update()
      }
    },
  }
}
