import { rentBedrooms, rentMercator, type RentRelease } from "../src/streeteasy-rent"
import type { Position } from "./investigation-map"
import {
  historyMonths,
  marketAreaKey,
  marketMetrics,
  marketObservation,
  marketReportName,
  rentalCuts,
  saleCuts,
  saleTypes,
  type MarketMetric,
  type MarketReport,
} from "../src/streeteasy-history"

const root = "/nyc/streeteasy"
async function raster(name: string, signal: AbortSignal) {
  const response = await fetch(`${root}/${name}.bin`, { signal })
  if (!response.ok || !response.body) throw new Error(`StreetEasy raster unavailable: ${name}`)
  return new Uint8Array(
    await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
  )
}

type HistoryRelease = RentRelease & { adjacent: number[][] }
let cached: { release: HistoryRelease; ids: Uint8Array } | undefined
async function rentGeography(signal: AbortSignal) {
  if (cached) return cached
  const [response, ids] = await Promise.all([
    fetch(`${root}/release.json`, { signal }),
    raster("areas", signal),
  ])
  if (!response.ok) throw new Error("StreetEasy release unavailable")
  const release = (await response.json()) as HistoryRelease
  if (ids.length !== release.width * release.height)
    throw new Error("StreetEasy area grid mismatch")
  return (cached = { release, ids })
}

const reports = new Map<string, MarketReport>()
async function report(name: string, signal: AbortSignal) {
  const prior = reports.get(name)
  if (prior) return prior
  const data = JSON.parse(
    new TextDecoder().decode(await raster(`history/${name}`, signal)),
  ) as MarketReport
  signal.throwIfAborted()
  if (data.months.join() !== historyMonths.join())
    throw new Error("StreetEasy history calendar mismatch")
  if (reports.size >= 10) reports.delete(reports.keys().next().value!)
  reports.set(name, data)
  return data
}
function historicalRent(
  ids: Uint8Array,
  release: HistoryRelease,
  prices: number[],
  signal: AbortSignal,
) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker("/rent-worker.js", { type: "module" })
    function dispose() {
      worker.terminate()
      signal.removeEventListener("abort", abort)
    }
    function abort() {
      dispose()
      reject(signal.reason)
    }
    signal.addEventListener("abort", abort, { once: true })
    worker.onmessage = (event) => {
      dispose()
      resolve(event.data)
    }
    worker.onerror = () => {
      dispose()
      reject(new Error("StreetEasy smoothing failed"))
    }
    worker.postMessage({ ids, width: release.width, adjacent: release.adjacent, prices })
  })
}

/** Timelines compare constant dollar or count scales. Only asking rents blend across borders. */
export async function streetEasyRentLayer(
  metric: MarketMetric,
  cut: number,
  date: string,
  signal: AbortSignal,
) {
  const [label, kind, unit, min, max] = marketMetrics[metric]
  const cuts = kind === "rent" ? rentalCuts : saleCuts
  const labels = kind === "rent" ? Object.values(rentBedrooms) : saleTypes
  const index = historyMonths.indexOf(date)
  if (!cuts[cut] || index < 0) throw new Error("Invalid StreetEasy selection")
  const latestRent = metric === "medianAskingRent" && date === historyMonths.at(-1)
  const [{ release, ids }, series, prebuilt] = await Promise.all([
    rentGeography(signal),
    latestRent
      ? null
      : Promise.all(cuts.map((type) => report(`${marketReportName(metric)}_${type}`, signal))),
    latestRent ? raster(Object.keys(rentBedrooms)[cut]!, signal) : null,
  ])
  signal.throwIfAborted()
  const values = release.areas.map((area) =>
    series
      ? series.map((r) =>
          marketObservation(metric, r.rows[marketAreaKey(area.borough, area.name)], index),
        )
      : area.medians,
  )
  const selected = values.map((row) => row[cut] ?? null)
  let colors: Uint8Array | null = prebuilt
  if (!colors && metric === "medianAskingRent")
    colors = await historicalRent(ids, release, [0, ...selected.map((n) => n ?? 0)], signal)
  if (!colors) {
    const palette = [
      0,
      ...selected.map((n) =>
        n === null ? 0 : 1 + Math.round(254 * Math.max(0, Math.min(1, (n - min) / (max - min)))),
      ),
    ]
    colors = new Uint8Array(ids.length)
    for (let i = 0; i < ids.length; i++) colors[i] = palette[ids[i]!]!
  }
  signal.throwIfAborted()
  if (colors.length !== ids.length) throw new Error("StreetEasy rent grid mismatch")
  const { width, height, bounds, areas } = release
  const [west, south, east, north] = bounds
  const month = new Date(`${date}-01`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  const image = ctx.createImageData(width, height)
  const diverging =
    metric === "rentGrowth" || metric === "inventoryGrowth" || metric === "saleListRatio"
  const palette = new Uint8ClampedArray(256 * 4)
  for (let i = 1; i < 256; i++) {
    const t = (i - 1) / 254
    const from = diverging ? (t < 0.5 ? [179, 78, 25] : [255, 248, 222]) : [225, 246, 240]
    const to = diverging && t < 0.5 ? [255, 248, 222] : [7, 89, 107]
    const weight = diverging ? (t < 0.5 ? t * 2 : t * 2 - 1) : t
    for (let j = 0; j < 3; j++) palette[i * 4 + j] = from[j]! * (1 - weight) + to[j]! * weight
    palette[i * 4 + 3] = 205
  }
  const pixels = new Uint32Array(image.data.buffer)
  const swatches = new Uint32Array(palette.buffer)
  for (let i = 0; i < colors.length; i++) {
    pixels[i] = swatches[colors[i]!]!
  }
  ctx.putImageData(image, 0, 0)
  function format(n: number, compact = false) {
    if (unit === "percent") return `${+(n * 100).toFixed(1)}%`
    if (unit === "dollars" && compact && n >= 1000000) return `$${n / 1000000}M`
    return `${unit === "dollars" ? "$" : ""}${n.toLocaleString("en-US")}${unit === "days" && !compact ? " days" : ""}`
  }
  return {
    surface: { canvas, bounds },
    label,
    scale: [
      (min ? "≤" : "") + format(min, true),
      format((min + max) / 2, true),
      format(max, true) + "+",
    ],
    coverage: selected.filter((n) => n !== null).length,
    month,
    inspect({ longitude, latitude }: Position) {
      const x = Math.floor((width * (longitude - west)) / (east - west))
      const y = Math.floor(
        (height * (rentMercator(north) - rentMercator(latitude))) /
          (rentMercator(north) - rentMercator(south)),
      )
      if (x < 0 || y < 0 || x >= width || y >= height) return
      const areaIndex = ids[y * width + x]! - 1
      const area = areas[areaIndex]
      if (!area) return
      const box = document.createElement("div")
      box.className = "market-summary"
      const title = document.createElement("b")
      title.textContent = `${area.name} · ${area.borough}`
      box.append(
        title,
        `${metric === "medianAskingRent" ? "Median asking rent" : label} · ${month}`,
      )
      for (const [i, label] of labels.entries()) {
        const row = document.createElement("div")
        const price = values[areaIndex]![i]
        const value = document.createElement("strong")
        value.textContent = price == null ? "Unavailable" : format(price)
        row.append(label, value)
        if (i === cut) row.className = "selected-rent"
        box.append(row)
      }
      const link = document.createElement("a")
      link.href = "https://streeteasy.com/blog/data-dashboard/"
      link.target = "_blank"
      link.rel = "noreferrer"
      link.textContent = "StreetEasy"
      box.append(link, " · Neighborhood data")
      return box
    },
  }
}
