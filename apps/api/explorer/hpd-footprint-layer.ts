import { footprintRanks, type FootprintCounts } from "../src/hpd-footprints"
import { mapLayerPolicy } from "../src/map-layer-policy"
import { mapLayers, type MapLayer } from "../src/map-layers"
import type { InvestigationMap } from "./investigation-map"

type Measure = "complaints" | "violations"
type Release = {
  version: number
  start: string
  end: string
  snapshot: string
  geometry: string
  covered: number
  rows: FootprintCounts[]
}
const colors = {
  complaints: ["#fbc7de", "#ec8ab4", "#d95891", "#ad2868", "#710c46"],
  violations: ["#ffd0a4", "#ff9c66", "#f2683c", "#c93321", "#861811"],
}
const zero = "#faffff"
const unknown = "#c6c9ca"
const number = (n: number) => n.toLocaleString("en-US")

/** Housing selections never occupy a heatmap axis. */
export function isFootprintLayer(id: MapLayer): id is Measure {
  return mapLayerPolicy[id].geometry === "footprint"
}

/** Both map renderers use the same exact BIN lookup for colors and evidence. */
export type FootprintLayer = {
  color: (bin: string) => string
  inspect: (bin: string) => HTMLElement
}

/** Match the legend gradient at every percentile, including adjacent high ranks. */
export function createFootprintLayer(rows: FootprintCounts[], measure: Measure): FootprintLayer {
  const column = measure === "complaints" ? 1 : 2
  const { population, ranks } = footprintRanks(rows, column)
  const lookup = new Map<number, FootprintCounts>()
  for (const row of rows) lookup.set(row[0], row)
  const stops = colors[measure].map((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
  )
  const palette = Array.from({ length: 100 }, (_, i) => {
    const position = (i / 99) * (stops.length - 1)
    const left = Math.min(Math.floor(position), stops.length - 2)
    const channels = stops[left]!.map((channel, j) =>
      Math.round(channel + (position - left) * (stops[left + 1]![j]! - channel)),
    )
    return `rgb(${channels.join(",")})`
  })
  return {
    color(bin) {
      const row = lookup.get(Number(bin))
      if (!row) return unknown
      const rank = ranks.get(row[column])
      return rank ? palette[rank - 1]! : zero
    },
    inspect(bin) {
      const row = lookup.get(Number(bin))
      const box = document.createElement("div")
      box.className = "hpd-map-summary"
      const title = document.createElement("b")
      title.textContent = `HPD · BIN ${bin}`
      box.append(title)
      function line(value: string) {
        const p = document.createElement("p")
        p.textContent = value
        box.append(p)
      }
      if (!row) {
        line("No unique HPD link for this footprint. Filing counts unavailable.")
        return box
      }
      const [, complaints, violations, problems, open, excluded] = row
      const rank = ranks.get(row[column])
      const count = (n: number, label: string) => `${number(n)} ${label}${n === 1 ? "" : "s"}`
      line(`${count(complaints, "complaint")} · ${count(problems, "problem")}`)
      line(`${count(violations, "violation")} · ${number(open)} open at extraction`)
      if (rank)
        line(
          `${measure === "complaints" ? "Complaint" : "Violation"} count: ${rank}/100 among ${number(population)} NYC buildings with ${measure}.`,
        )
      else line(`No linked ${measure} in this period.`)
      if (excluded)
        line(`${number(excluded)} conflicting records excluded across the full HPD release.`)
      return box
    },
  }
}

/** Load one pinned citywide count file per date window, independently of area layers. */
export function setupFootprintLayer(
  map: InvestigationMap,
  dates: HTMLSelectElement,
  selected: Set<MapLayer>,
  refresh: () => void,
) {
  const legend = document.getElementById("hpd-legend")!
  const control = document.getElementById("hpd-measure") as HTMLSelectElement
  const note = document.getElementById("hpd-map-note")!
  const ramp = document.getElementById("hpd-ramp")!
  const zoom = document.getElementById("hpd-zoom")!
  const root = "/nyc/hpd-footprints"
  let cache: Release | undefined
  let controller: AbortController | undefined
  let active = ""
  control.onchange = () => {
    const id = control.value as Measure
    if (selected.delete(id)) selected.add(id)
    refresh()
  }
  function updateZoom() {
    zoom.hidden = map.worldPixels() >= 256 * 2 ** 15
  }
  zoom.onclick = () =>
    map.move({
      ...map.view(),
      zoom: map.view().zoom + Math.log2((256 * 2 ** 17) / map.worldPixels()),
    })
  map.onMove(updateZoom)
  async function load(start: string, measure: Measure, signal: AbortSignal) {
    if (cache?.start !== start) {
      const [response, manifest, geometry] = await Promise.all([
        fetch(`${root}/${start}.bin`, { signal }),
        fetch(`${root}/manifest.json`, { signal }),
        fetch("/nyc/vector.json", { signal }),
      ])
      if (!response.ok || !response.body || !manifest.ok || !geometry.ok)
        throw new Error("HPD footprint asset unavailable")
      const [data, release, vector] = await Promise.all([
        new Response(
          response.body.pipeThrough(new DecompressionStream("gzip")),
        ).json() as Promise<Release>,
        manifest.json() as Promise<Release>,
        geometry.json() as Promise<{ sha256: string }>,
      ])
      signal.throwIfAborted()
      if (
        data.version !== 1 ||
        data.start !== start ||
        data.end !== "2026-12-01" ||
        data.snapshot !== release.snapshot ||
        data.geometry !== vector.sha256 ||
        data.rows.length !== release.covered
      )
        throw new Error("HPD footprint snapshot mismatch")
      cache = data
    }
    map.footprints(createFootprintLayer(cache.rows, measure))
    note.textContent = "White: none linked · Gray: unavailable"
    ramp.hidden = false
  }
  return () => {
    const ids = [...selected].filter(isFootprintLayer)
    const measure = ids.at(-1)
    const key = measure ? `${ids.join(",")}:${dates.value}` : ""
    if (active === key) return
    active = key
    controller?.abort()
    map.footprints()
    legend.hidden = !measure
    if (!measure) return
    updateZoom()
    control.replaceChildren(...ids.map((id) => new Option(mapLayers[id][0], id)))
    control.value = measure
    control.disabled = ids.length === 1
    ramp.hidden = true
    ramp.style.background = `linear-gradient(to right,${colors[measure].join(",")})`
    note.textContent = "Loading building counts…"
    controller = new AbortController()
    const { signal } = controller
    void load(dates.value, measure, signal).catch(() => {
      if (signal.aborted) return
      active = "failed"
      note.textContent = "Building counts unavailable. Toggle the layer to retry."
    })
  }
}
