import type { InvestigationMap, MapEvidence } from "./investigation-map"

type Shape = NonNullable<MapEvidence["lots"]>
type Metric = number | null
type Parcel = [
  string,
  string | null,
  Metric,
  Metric,
  Metric,
  Metric,
  Metric,
  Metric,
  Metric,
  string[],
  string | null,
  [number, number, number, number],
  Shape,
]

function decode([
  id,
  address,
  year,
  homes,
  area,
  floors,
  buildings,
  far,
  land,
  zones,
  sheet,
  bounds,
  lots,
]: Parcel) {
  const [w, s, e, n] = bounds
  return {
    id,
    address: address || `Lot ${id}`,
    year,
    homes,
    area,
    floors,
    buildings,
    far,
    land,
    zones,
    sheet,
    lots,
    w,
    s,
    e,
    n,
    density: area && homes != null ? Math.round((homes * 43560) / area) : null,
    at: { latitude: (n + s) / 2, longitude: (e + w) / 2 },
  }
}
/** PLUTO fields belong to a tax lot, including where several buildings share it. */
export type DevelopmentLot = ReturnType<typeof decode>
type Catalog = {
  pluto: string
  zoningRevision: number
  tiles: Record<string, string>
  snapshot: string
}
let catalog: Promise<Catalog> | undefined
const cache = new Map<string, DevelopmentLot[]>()
const pending = new Map<string, Promise<DevelopmentLot[]>>()
const root = "/nyc/development"

async function tile(key: string) {
  const response = await fetch(`${root}/${key}.bin`)
  if (!response.ok || !response.body) throw Error("Development tile unavailable")
  const rows = (await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).json()) as Parcel[]
  const page = rows.map(decode)
  if (cache.size >= 36) cache.delete(cache.keys().next().value!)
  cache.set(key, page)
  return page
}

/** Load intersecting Digital Tax Map tiles, deduplicating lots across tile edges. */
export async function developmentLots(
  view: ReturnType<InvestigationMap["view"]>,
  signal: AbortSignal,
  progress: (lots: Map<string, DevelopmentLot>) => void,
) {
  catalog ??= fetch(`${root}/index.json`)
    .then(async (response) => {
      if (!response.ok) throw Error("Development catalog unavailable")
      return (await response.json()) as Catalog
    })
    .catch((error) => {
      catalog = undefined
      throw error
    })
  const manifest = await catalog
  signal.throwIfAborted()
  const keys: string[] = []
  const distance = (key: string) => {
    const [y, x] = key.split("_").map(Number)
    return Math.hypot(y! + 0.5 - view.latitude * 100, x! + 0.5 - view.longitude * 100)
  }
  for (let y = Math.floor(view.south * 100); y <= view.north * 100; y++)
    for (let x = Math.floor(view.west * 100); x <= view.east * 100; x++) {
      const key = `${y}_${x}`
      if (manifest.tiles[key]) keys.push(key)
    }
  keys.sort((a, b) => distance(a) - distance(b))
  if (keys.length > 36) throw Error("Development extent too large")
  const lots = new Map<string, DevelopmentLot>()
  let failed = false
  await Promise.all(
    keys.map(async (key) => {
      // Adjacent camera positions share requests; only the current view may paint.
      let page = cache.get(key)
      if (!page) {
        const request = pending.get(key) ?? tile(key).finally(() => pending.delete(key))
        pending.set(key, request)
        try {
          page = await request
        } catch {
          failed = true
          return
        }
      }
      signal.throwIfAborted()
      for (const lot of page)
        if (lot.e >= view.west && lot.w <= view.east && lot.n >= view.south && lot.s <= view.north)
          lots.set(lot.id, lot)
      progress(lots)
    }),
  )
  return { lots, manifest, failed }
}

const teal = ["#daeae2", "#98d2bb", "#40ab9c", "#126c79", "#173359"]
const uses = [
  "1–2 family",
  "Walk-up",
  "Elevator",
  "Mixed",
  "Commercial",
  "Industrial",
  "Transport",
  "Public",
  "Open space",
  "Parking",
  "Vacant",
]
const landColors = [
  "#f5dc80",
  "#f4ab49",
  "#c96c1c",
  "#a45884",
  "#c43943",
  "#8163bd",
  "#888088",
  "#4793ce",
  "#439559",
  "#8f7251",
  "#c0c4c4",
]
function scale(
  labels: string[],
  colors: string[],
  measure: (lot: DevelopmentLot) => number | null,
  breaks: number[],
) {
  return {
    labels,
    colors,
    bin: (lot: DevelopmentLot) => {
      const n = measure(lot)
      return n == null ? -1 : breaks.filter((b) => n >= b).length
    },
  }
}
/** The zoning palette groups primary districts; full codes appear on selection. */
export const developmentLenses = {
  homes: scale(["0", "1–2", "3–9", "10–39", "40+"], teal, (l) => l.homes, [1, 3, 10, 40]),
  density: scale(
    ["0", "1–24", "25–74", "75–149", "150+"],
    teal,
    (l) => l.density,
    [1, 25, 75, 150],
  ),
  age: scale(
    ["Pre-1920", "1920–39", "1940–69", "1970–99", "2000+"],
    ["#863717", "#cd6735", "#e6ad52", "#89b8c3", "#244b79"],
    (l) => l.year,
    [1920, 1940, 1970, 2000],
  ),
  far: scale(["<1", "1–<2", "2–<4", "4–<6", "6+"], teal, (l) => l.far, [1, 2, 4, 6]),
  land: { labels: uses, colors: landColors, bin: (l: DevelopmentLot) => (l.land ?? 0) - 1 },
  zoning: {
    labels: ["R1–5", "R6–7", "R8–12", "Commercial", "Manufacturing", "Other"],
    colors: ["#f3ce52", "#e18838", "#b55024", "#bc3456", "#7550af", "#579881"],
    bin(l: DevelopmentLot) {
      const z = l.zones[0]
      if (!z) return -1
      if (z.startsWith("R")) {
        const n = Number(z.match(/\d+/)?.[0])
        return n <= 5 ? 0 : n <= 7 ? 1 : 2
      }
      return z.startsWith("C") ? 3 : z.startsWith("M") ? 4 : 5
    },
  },
}
