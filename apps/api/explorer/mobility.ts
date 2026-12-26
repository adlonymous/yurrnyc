import { mapLayers, mobilityLayers, type MapLayer } from "../src/map-layers"
import { mapLayerPolicy } from "../src/map-layer-policy"
import type { InvestigationMap } from "./investigation-map"
import { meterCurbPopup, type MeterCurb } from "./curb-details"

type Overlay = keyof typeof mobilityLayers | "recreation"
type Line = [[number, number][], string | MeterCurb, string, "Bus" | "Protected" | "Painted" | null]
const paintedLaneColor = "#138cae"

function laneKey(entries: [string, string, number?][]) {
  const key = document.createElement("div")
  key.className = "lane-key"
  for (const [label, color, width = 4] of entries) {
    const entry = document.createElement("span")
    entry.style.setProperty("--lane", color)
    entry.style.setProperty("--lane-width", `${width}px`)
    entry.textContent = label
    key.append(entry)
  }
  return key
}
type Place = [number, number, string, string, string[]]
type Station = [number, number, string, string]
type DockReport = {
  station_id: string
  is_installed: number
  is_renting: number
  is_returning: number
  last_reported: number
  num_bikes_available: number
  num_docks_available: number
}
const root = "/nyc/mobility"
const files = new Map<string, Promise<unknown>>()

/** NYC mobility files are immutable for one loaded map session. */
export function mobilityFile<T>(name: string): Promise<T> {
  if (!files.has(name))
    files.set(
      name,
      fetch(`${root}/${name}`)
        .then(async (response) => {
          if (!response.ok || !response.body) throw new Error("Mobility data unavailable")
          return name.endsWith(".bin")
            ? new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json()
            : response.json()
        })
        .catch((error) => {
          files.delete(name)
          throw error
        }),
    )
  return files.get(name)! as Promise<T>
}

/** Unverified availability stays unknown, including disabled stations and stale GBFS reports. */
export function dockAvailability(report: DockReport | undefined, now: number) {
  if (
    !report ||
    report.is_installed !== 1 ||
    !Number.isFinite(report.last_reported) ||
    now - report.last_reported > 300 ||
    report.last_reported > now + 60
  )
    return
  const valid = (count: number) => Number.isInteger(count) && count >= 0
  return {
    bikes:
      report.is_renting === 1 && valid(report.num_bikes_available)
        ? report.num_bikes_available
        : undefined,
    docks:
      report.is_returning === 1 && valid(report.num_docks_available)
        ? report.num_docks_available
        : undefined,
    time: new Date(report.last_reported * 1000).toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
    }),
  }
}

/** Map overlays drawn as individual sites or continuous street geometry. */
export function isMobility(id: MapLayer): id is Overlay {
  return id === "recreation" || Object.hasOwn(mobilityLayers, id)
}

/** Multiple court selections share the same NYC Parks facility inventory. */
export function mobilityDataset(id: Overlay) {
  return mapLayerPolicy[id].measure === "park-sites" ? "recreation" : id
}

function details(title: string, lines: string[], source: string) {
  const box = document.createElement("div")
  box.className = "city-popup transport-popup"
  const heading = document.createElement("b")
  heading.textContent = title
  box.append(heading)
  for (const line of lines) {
    const p = document.createElement("p")
    p.textContent = line
    box.append(p)
  }
  const link = document.createElement("a")
  link.textContent = source
  link.target = "_blank"
  link.rel = "noreferrer"
  link.href = source.startsWith("MTA")
    ? "https://www.mta.info/developers"
    : source.startsWith("Citi Bike")
      ? "https://citibikenyc.com/system-data"
      : `https://data.cityofnewyork.us/d/${source.split(" ")[0]}`
  box.append(link)
  return box
}

/** Keep overlay points independent from heatmap axes and address investigation markers. */
export function setupMobility(
  map: InvestigationMap,
  selected: Set<MapLayer>,
  focusedBusRoutes: ReadonlySet<string>,
) {
  const group = map.group("city:mobility")
  const status = document.getElementById("mobility-status")!
  let generation = 0,
    previous = ""
  let reports = new Map<string, DockReport>()
  let timer: number | undefined
  let openStation: { id: string; node: HTMLElement } | undefined
  function availability(id: string) {
    const data = dockAvailability(reports.get(id), Date.now() / 1000)
    return data
      ? `${data.bikes ?? "—"} bikes · ${data.docks ?? "—"} open docks · ${data.time} ET`
      : "Current bikes and docks unavailable."
  }
  async function refreshDocks() {
    try {
      const response = await fetch("/v1/map/citi-bike")
      if (!response.ok) throw new Error("Citi Bike status unavailable")
      const feed: { data: { stations: DockReport[] } } = await response.json()
      reports = new Map(feed.data.stations.map((row) => [row.station_id, row]))
    } catch {
      reports.clear()
    }
    if (openStation?.node.isConnected) openStation.node.textContent = availability(openStation.id)
    if (selected.has("citiBike")) {
      previous = ""
      void update()
    }
  }
  async function update() {
    const ids = [...selected]
      .filter(isMobility)
      .filter((id) => id !== "busLanes" || !focusedBusRoutes.size)
    const { north, south, east, west, zoom } = map.view()
    const key = ids.length ? [...ids, north, south, east, west, zoom].join(":") : ""
    if (key === previous) return
    previous = key
    const current = ++generation
    if (selected.has("citiBike") && timer === undefined) {
      timer = window.setInterval(refreshDocks, 60000)
      void refreshDocks()
    } else if (!selected.has("citiBike") && timer !== undefined) {
      clearInterval(timer)
      timer = undefined
      reports.clear()
      openStation = undefined
    }
    group.clear()
    const messages: string[] = []
    if (selected.has("citiBike"))
      messages.push("Citi Bike: blue = open docks, red = full, gray = unknown")
    status.replaceChildren()
    if (ids.includes("meterZones") && zoom >= 15)
      status.append(
        laneKey([
          ["Parking sign", mapLayers.parking[1], 3],
          ["Metered curb", mapLayers.meterZones[1]],
        ]),
      )
    if (ids.includes("busLanes"))
      status.append(
        laneKey([
          ["Bus route", mapLayers.busRoutes[1], 2.5],
          ["Dedicated bus lane", mapLayers.busLanes[1], 5],
        ]),
      )
    if (ids.includes("bikeLanes"))
      status.append(
        laneKey([
          ["Protected bike lane", mapLayers.bikeLanes[1]],
          ["Painted bike lane", paintedLaneColor],
        ]),
      )
    if (messages.length) status.append(messages.join(" · "))
    const visible = (lat: number, lon: number) =>
      lat >= south && lat <= north && lon >= west && lon <= east
    const datasets = new Set(ids.map(mobilityDataset))
    await Promise.all(
      [...datasets].map(async (id) => {
        if (id === "meterZones" && zoom < 15) return
        try {
          const file = id + ".bin"
          const [label, color] = mapLayers[id]
          if (id === "bikeLanes" || id === "busLanes" || id === "meterZones") {
            const lines = await mobilityFile<Line[]>(file)
            if (current !== generation) return
            for (const [path, name, ref, lane] of lines) {
              if (
                path.every(([lat]) => lat < south) ||
                path.every(([lat]) => lat > north) ||
                path.every(([, lon]) => lon < west) ||
                path.every(([, lon]) => lon > east)
              )
                continue
              const line = path.map(([latitude, longitude]) => ({ latitude, longitude }))
              group.add({
                at: line[Math.floor(line.length / 2)]!,
                line,
                color: lane === "Painted" ? paintedLaneColor : color,
                radius: 0,
                weight:
                  lane === "Bus" || lane === "Protected"
                    ? zoom < 15
                      ? 3.5
                      : 5
                    : zoom < 15
                      ? 2
                      : 4,
                popup: () =>
                  typeof name !== "string"
                    ? meterCurbPopup(name)
                    : details(
                        id === "bikeLanes" && lane ? `${lane} bike lane` : label,
                        [
                          name,
                          id === "meterZones"
                            ? "Check posted signs. No occupancy data."
                            : "NYC DOT",
                        ],
                        ref,
                      ),
              })
            }
          } else if (id === "recreation") {
            const sites = await mobilityFile<Place[]>(file)
            if (current !== generation) return
            for (const [latitude, longitude, name, ref, tags] of sites) {
              if (!visible(latitude, longitude)) continue
              const sport = ids.find((k) => tags.includes(k))
              if (!sport && !selected.has("recreation")) continue
              group.add({
                at: { latitude, longitude },
                color: sport ? mapLayers[sport][1] : color,
                radius: 5,
                weight: 1.5,
                popup: () =>
                  details(
                    name.replace(/ · ([^·]+) · \1 · /, " · $1 · "),
                    ["NYC Parks · Access and condition unverified."],
                    ref,
                  ),
              })
            }
          } else if (id === "citiBike") {
            const stations = await mobilityFile<Station[]>(file)
            if (current !== generation) return
            for (const [latitude, longitude, name, station] of stations) {
              if (!visible(latitude, longitude)) continue
              const docks = dockAvailability(reports.get(station), Date.now() / 1000)?.docks
              group.add({
                at: { latitude, longitude },
                color: docks === undefined ? "#646464" : docks === 0 ? "#c22121" : color,
                radius: 6,
                weight: 1.5,
                popup: () => {
                  const box = details(name, [availability(station)], `Citi Bike · ${station}`)
                  openStation = { id: station, node: box.querySelector("p")! }
                  return box
                },
              })
            }
          }
        } catch {
          if (current === generation) {
            previous = "retry"
            status.append(` ${mapLayers[id][0]} unavailable`)
          }
        }
      }),
    )
  }
  map.onMove(update)
  return update
}
