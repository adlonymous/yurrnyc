import {
  mapLayers,
  tilesPerDegree,
  type MapLayer,
  type LayerInventory,
  type LayerPoint,
} from "../src/map-layers"
import type { InvestigationMap } from "./investigation-map"

/** Display dated visits, permits and street reports at their recorded coordinates only. */
export function setupActivitySites(
  map: InvestigationMap,
  selected: Set<MapLayer>,
  dates: HTMLSelectElement,
  read: (path: string, signal: AbortSignal) => Promise<LayerPoint[]>,
) {
  const group = map.group("city:activity")
  const status = document.getElementById("site-status")!
  let last = "",
    controller: AbortController | undefined
  let inventory: LayerInventory | undefined
  async function update() {
    const ids = (["construction", "rodents", "street_conditions", "roadwork"] as const).filter(
      (id) => selected.has(id),
    )
    const { north, east, south, west, zoom } = map.view()
    const start = dates.value
    const key = ids.length ? [...ids, start, north, east, south, west, zoom].join(":") : ""
    if (key === last) return
    last = key
    controller?.abort()
    group.clear()
    status.textContent = ""
    if (!ids.length) return
    if (zoom < 15) {
      status.textContent = "Zoom in to see reports, permits and inspections"
      return
    }
    const { signal } = (controller = new AbortController())
    try {
      inventory ??= (await (
        await fetch("/nyc/layers/index.json", { signal })
      ).json()) as LayerInventory
      const catalog = inventory
      const sites = new Map<string, Map<MapLayer, LayerPoint[]>>()
      for (const id of ids) {
        const tiles = catalog[id].tiles.filter((tile) => {
          const [y, x] = tile.split("_").map(Number)
          return (
            y! >= Math.floor(south * tilesPerDegree) &&
            y! <= north * tilesPerDegree &&
            x! >= Math.floor(west * tilesPerDegree) &&
            x! <= east * tilesPerDegree
          )
        })
        const rows = await Promise.all(tiles.map((tile) => read(`${id}/${tile}`, signal)))
        signal.throwIfAborted()
        for (const page of rows)
          for (const row of page) {
            const [lat, lng, date] = row
            if (date < start || lat < south || lat > north || lng < west || lng > east) continue
            const key = `${lat},${lng}`
            if (!sites.has(key)) sites.set(key, new Map())
            const records = sites.get(key)!
            if (!records.has(id)) records.set(id, [])
            records.get(id)!.push(row)
          }
      }
      for (const records of sites.values()) {
        const [id, items] = [...records].at(-1)!
        const [latitude, longitude] = items[0]!
        group.add({
          at: { latitude, longitude },
          radius: 5,
          weight: 1.5,
          color: mapLayers[id][1],
          popup: () => {
            const box = document.createElement("div")
            box.className = "city-popup"
            for (const [layer, rows] of records) {
              const heading = document.createElement("b")
              heading.textContent = `${mapLayers[layer][0]} · ${rows.length}`
              const note = document.createElement("p")
              note.textContent = catalog[layer].note
              box.append(heading, note)
              for (const [, , date, label, source] of rows.sort((a, b) =>
                b[2].localeCompare(a[2]),
              )) {
                const entry = document.createElement("p")
                entry.textContent = `${date.slice(0, 10)} · ${label} · ${source}`
                box.append(entry)
              }
            }
            return box
          },
        })
      }
    } catch {
      if (!signal.aborted) {
        last = "retry"
        status.textContent = "Site records unavailable. Try again."
      }
    }
  }
  map.onMove(update)
  return update
}
