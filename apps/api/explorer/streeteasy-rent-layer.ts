import { rentBedrooms, rentMercator, type RentRelease } from "../src/streeteasy-rent"
import type { Position } from "./investigation-map"

const root = "/nyc/streeteasy"
async function raster(name: string, signal: AbortSignal) {
  const response = await fetch(`${root}/${name}.bin`, { signal })
  if (!response.ok || !response.body) throw new Error(`StreetEasy raster unavailable: ${name}`)
  return new Uint8Array(
    await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
  )
}

let cached: { release: RentRelease; ids: Uint8Array } | undefined
async function rentGeography(signal: AbortSignal) {
  if (cached) return cached
  const [response, ids] = await Promise.all([
    fetch(`${root}/release.json`, { signal }),
    raster("areas", signal),
  ])
  if (!response.ok) throw new Error("StreetEasy release unavailable")
  const release = (await response.json()) as RentRelease
  if (ids.length !== release.width * release.height)
    throw new Error("StreetEasy area grid mismatch")
  return (cached = { release, ids })
}

/** Shading blends at borders; inspect the original neighborhood independently of the color. */
export async function streetEasyRentLayer(key: string, signal: AbortSignal) {
  const cut = Object.keys(rentBedrooms).indexOf(key)
  if (cut < 0) throw new Error("Unknown StreetEasy bedroom filter")
  const [{ release, ids }, colors] = await Promise.all([rentGeography(signal), raster(key, signal)])
  signal.throwIfAborted()
  if (colors.length !== ids.length) throw new Error("StreetEasy rent grid mismatch")
  const { width, height, bounds, areas } = release
  const [west, south, east, north] = bounds
  const month = new Date(`${release.month}-01`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  const image = ctx.createImageData(width, height)
  for (let i = 0; i < colors.length; i++) {
    if (!colors[i]) continue
    const t = (colors[i]! - 1) / 254
    image.data[i * 4] = 225 - 218 * t
    image.data[i * 4 + 1] = 246 - 157 * t
    image.data[i * 4 + 2] = 240 - 133 * t
    image.data[i * 4 + 3] = 205
  }
  ctx.putImageData(image, 0, 0)
  return {
    surface: { canvas, bounds },
    label: "Monthly asking rent",
    scale: ["≤$1,500", "$4,500", "$7,500+"],
    month,
    inspect({ longitude, latitude }: Position) {
      const x = Math.floor((width * (longitude - west)) / (east - west))
      const y = Math.floor(
        (height * (rentMercator(north) - rentMercator(latitude))) /
          (rentMercator(north) - rentMercator(south)),
      )
      if (x < 0 || y < 0 || x >= width || y >= height) return
      const area = areas[ids[y * width + x]! - 1]
      if (!area) return
      const box = document.createElement("div")
      box.className = "market-summary"
      const title = document.createElement("b")
      title.textContent = `${area.name} · ${area.borough}`
      box.append(title, `Median asking rent · ${month}`)
      for (const [i, label] of Object.values(rentBedrooms).entries()) {
        const row = document.createElement("div")
        const price = area.medians[i]
        const value = document.createElement("strong")
        value.textContent = price == null ? "Unavailable" : `$${price.toLocaleString("en-US")}`
        row.append(label, value)
        if (i === cut) row.className = "selected-rent"
        box.append(row)
      }
      const link = document.createElement("a")
      link.href = "https://streeteasy.com/blog/data-dashboard/"
      link.target = "_blank"
      link.rel = "noreferrer"
      link.textContent = "StreetEasy"
      box.append(link, " · Neighborhood medians")
      return box
    },
  }
}
