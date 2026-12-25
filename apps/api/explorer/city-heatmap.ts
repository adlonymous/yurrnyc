import { cellsPerDegree, type LayerCell } from "../src/map-layers"
import type { Position } from "./investigation-map"
import type { MarketSurface } from "./zillow-market-layer"

/** An area fill can be a continuous texture or discrete ZIP polygons. */
export type CitySurface = Pick<CityHeatmap, "canvas" | "bounds"> | MarketSurface

/** Shared heatmap road styling keeps white reserved for low record density. */
export const heatmapRoads = {
  color: "#243d4b",
  avenueWidth: 55,
  avenueOpacity: 0.63,
  sideStreetOpacity: 0.18,
  closeOpacity: 0.48,
  curbOpacity: 0.35,
}

// A fixed Web Mercator texture keeps the same comparison population at every zoom.
const west = -74.3,
  east = -73.66,
  north = 40.96,
  south = 40.44
const mercator = (lat: number) => (Math.asinh(Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI
const width = 1024,
  scale = width / (east - west),
  top = mercator(north)
const height = Math.round((top - mercator(south)) * scale)
const xFor = (longitude: number) => (longitude - west) * scale
const yFor = (latitude: number) => (top - mercator(latitude)) * scale
const reach = (500 * scale) / (111195 * Math.cos((40.7 * Math.PI) / 180))
type Cell = { x: number; y: number; count: number; row: number; col: number }

/** The shaded surface and click inspection share the exact same contributing cells. */
export type CityHeatmap = {
  canvas: HTMLCanvasElement
  scores: Uint8Array
  bounds: [number, number, number, number]
  inspect: (at: Position) => { score: number; cells: Cell[] } | undefined
}

/** Assign tied positive values their middle percentile. Zero means no contributing records. */
export function rankHeatPixels(values: Float32Array) {
  const sorted = values.filter((n) => n > 0).sort()
  const ranks = new Uint8Array(values.length)
  if (!sorted.length) return ranks
  const breaks: number[] = []
  for (let i = 1; i < 100; i++) breaks.push(sorted[Math.floor((sorted.length * i) / 100)]!)
  for (let i = 0; i < values.length; i++) {
    const n = values[i]!
    if (!n) continue
    let low = 0,
      high = breaks.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (breaks[mid]! < n) low = mid + 1
      else high = mid
    }
    let end = low
    while (breaks[end] === n) end++
    ranks[i] = 1 + Math.round((low + end) / 2)
  }
  return ranks
}

let landMask: Uint8ClampedArray | undefined
/** Clip at the local basemap shoreline and exclude water from the rank distribution. */
export async function heatmapLand(signal: AbortSignal) {
  if (landMask) return landMask
  const response = await fetch("/nyc/land.bin", { signal })
  if (!response.ok || !response.body) throw new Error("NYC heatmap land mask unavailable")
  const polygons = (await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).json()) as [number, number][][][]
  signal.throwIfAborted()
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  for (const polygon of polygons) {
    ctx.beginPath()
    for (const ring of polygon) {
      for (const [i, [lon, lat]] of ring.entries()) {
        if (i === 0) ctx.moveTo(xFor(lon), yFor(lat))
        else ctx.lineTo(xFor(lon), yFor(lat))
      }
      ctx.closePath()
    }
    ctx.fill("evenodd")
  }
  landMask = ctx.getImageData(0, 0, width, height).data
  return landMask
}

/** Smooth monthly grid counts within about 500 m, then rank supported NYC land pixels. */
export function cityHeatmap(
  rows: LayerCell[],
  month: number,
  color: string,
  land: Uint8ClampedArray,
): CityHeatmap {
  const values = new Float32Array(width * height)
  const cells: Cell[] = []
  for (const row of rows) {
    let count = 0
    for (let i = 2 + month; i < row.length; i++) count += row[i]!
    if (!count) continue
    const x = xFor((row[1] + 0.5) / cellsPerDegree),
      y = yFor((row[0] + 0.5) / cellsPerDegree)
    cells.push({ x, y, count, row: row[0], col: row[1] })
    for (let j = Math.max(0, Math.floor(y - reach)); j < height && j < y + reach; j++) {
      const dy = (j + 0.5 - y) ** 2
      for (let i = Math.max(0, Math.floor(x - reach)); i < width && i < x + reach; i++) {
        const w = 1 - ((i + 0.5 - x) ** 2 + dy) / (reach * reach)
        if (w > 0) values[j * width + i]! += count * w * w * w * w
      }
    }
  }
  for (let i = 0; i < values.length; i++) if (!land[i * 4 + 3]) values[i] = 0
  const scores = rankHeatPixels(values)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  const image = ctx.createImageData(width, height)
  const rgb = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16))
  for (let i = 0; i < scores.length; i++) {
    const t = scores[i]! / 100
    if (!t) continue
    for (let c = 0; c < 3; c++)
      image.data[i * 4 + c] = 255 * (1 - t) ** 2 + rgb[c]! * (1 - (1 - t) ** 2) * (1 - 0.42 * t * t)
    image.data[i * 4 + 3] = land[i * 4 + 3]! * (0.1 + 0.7 * t)
  }
  ctx.putImageData(image, 0, 0)
  return {
    canvas,
    scores,
    bounds: [west, south, east, north],
    inspect({ latitude, longitude }) {
      const x = Math.floor(xFor(longitude)),
        y = Math.floor(yFor(latitude))
      if (x < 0 || x >= width || y < 0 || y >= height || !land[(y * width + x) * 4 + 3]) return
      return {
        score: scores[y * width + x]!,
        cells: cells.filter((c) => (c.x - x - 0.5) ** 2 + (c.y - y - 0.5) ** 2 < reach * reach),
      }
    },
  }
}

/** Interpolate the four comparison colors using independent horizontal and vertical ranks. */
export function heatmapBlendColor(x: number, y: number) {
  const a = x / 100,
    b = y / 100
  return [245, 243, 239].map((base, k) =>
    Math.round(
      (1 - b) * (base * (1 - a) + [143, 74, 192][k]! * a) +
        b * ([15, 159, 123][k]! * (1 - a) + [34, 32, 86][k]! * a),
    ),
  )
}

/** Use the same color table for the map and legend. Zero on either axis means unranked. */
export function blendHeatmaps(first: CityHeatmap, second: CityHeatmap, legend: HTMLCanvasElement) {
  const ctx = legend.getContext("2d")!
  const key = ctx.createImageData(100, 100)
  for (let y = 1; y <= 100; y++)
    for (let x = 1; x <= 100; x++)
      key.data.set([...heatmapBlendColor(x, y), 212], 4 * ((100 - y) * 100 + x - 1))
  ctx.putImageData(key, 0, 0)
  const palette = new Uint32Array(key.data.buffer)
  const map = first.canvas.getContext("2d")!
  const image = map.createImageData(width, height)
  const pixels = new Uint32Array(image.data.buffer)
  for (let i = 0; i < pixels.length; i++) {
    const a = first.scores[i]!,
      b = second.scores[i]!
    if (a && b) pixels[i] = palette[(100 - b) * 100 + a - 1]!
  }
  map.putImageData(image, 0, 0)
}
