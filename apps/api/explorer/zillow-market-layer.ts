import {
  marketChange,
  zipMarketRanks,
  type ZipPolygon,
  type ZillowRelease,
} from "../src/zillow-market"
import { containsMapPoint } from "./address-neighborhood"
import type { Position } from "./investigation-map"

/** Each market polygon has one constant color, including at high zoom. */
export type MarketSurface = { polygons: (ZipPolygon & { color: string })[] }
const labels = {
  rent: "Monthly asking rent",
  home: "Home value",
  rentChange: "Annual rent change",
  homeChange: "Annual value change",
}
type Measure = keyof typeof labels
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
})
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
})
function resource<T>(name: string) {
  let pending: Promise<T> | undefined
  async function load(): Promise<T> {
    const response = await fetch(`/nyc/${name}.bin`)
    if (!response.ok || !response.body) throw new Error(`Zillow asset unavailable: ${name}`)
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json()
  }
  return () =>
    (pending ??= load().catch((error) => {
      pending = undefined
      throw error
    }))
}
const markets = resource<ZillowRelease>("zillow-market")
const boundaries = resource<ZipPolygon[]>("zillow-zcta")
function month(data: ZillowRelease) {
  return new Date(data.dates.at(-1)!).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}
function detail(data: ZillowRelease, zip: string) {
  const box = document.createElement("div")
  box.className = "market-summary"
  const title = document.createElement("b")
  title.textContent = `ZIP ${zip} · ${month(data)}`
  box.append(title)
  for (const key of ["rent", "home"] as const) {
    const row = document.createElement("div")
    const series = data.markets[zip]?.[key]
    const current = series?.at(-1),
      change = marketChange(series)
    row.textContent = labels[key]
    const value = document.createElement("strong")
    value.textContent = current ? dollars.format(current) : "Unavailable"
    row.append(value)
    box.append(row)
    if (current) {
      const note = document.createElement("small")
      note.textContent =
        change === null
          ? "Annual change unavailable"
          : `${percent.format(change / 100)} vs. ${dollars.format(series![0]!)} a year ago`
      box.append(note)
    }
  }
  const link = document.createElement("a")
  link.href = "https://www.zillow.com/research/data/"
  link.target = "_blank"
  link.rel = "noreferrer"
  link.textContent = "Zillow Research"
  box.append(link, " · Typical ZIP values")
  return box
}
/** Address investigations follow the resolved postal ZIP, even outside the Census approximation. */
export async function showAddressMarket(
  target: HTMLElement,
  zip: string | undefined,
  signal: AbortSignal,
) {
  target.replaceChildren()
  target.hidden = true
  if (!zip || document.documentElement.hasAttribute("data-public-release")) return
  try {
    const data = await markets()
    if (signal.aborted) return
    target.replaceChildren(detail(data, zip))
  } catch {
    if (signal.aborted) return
    target.textContent = "Zillow market data unavailable."
  }
  target.hidden = false
}
/** Build the market picker and keep the off option available for restoring heatmaps. */
export function marketPicker(refresh: () => void) {
  const control = document.createElement("select")
  control.id = "market-measure"
  control.setAttribute("aria-label", "Housing market")
  control.add(new Option("Off · Show selected heatmaps", ""))
  const zillow = document.createElement("optgroup")
  zillow.label = "Zillow · ZIP"
  for (const [key, label] of Object.entries(labels)) zillow.append(new Option(label, key))
  if (!document.documentElement.hasAttribute("data-public-release")) control.append(zillow)
  control.onchange = refresh
  return control
}
/** Rank all NYC ZIPs with published observations before joining Census geography. */
export async function zipMarketLayer(key: string) {
  if (!Object.hasOwn(labels, key)) throw new Error("Unknown Zillow measure")
  const measure = key as Measure
  const [data, areas] = await Promise.all([markets(), boundaries()])
  const values: Record<string, number | null> = {}
  for (const [zip, row] of Object.entries(data.markets)) {
    const series = measure.startsWith("rent") ? row.rent : row.home
    values[zip] = measure.endsWith("Change") ? marketChange(series) : (series?.at(-1) ?? null)
  }
  const { ranks, population } = zipMarketRanks(values)
  const prices = Object.values(values)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b)
  const scale =
    measure === "rent" && population
      ? [
          prices[0]!,
          (prices[Math.floor((prices.length - 1) / 2)]! + prices[Math.floor(prices.length / 2)]!) /
            2,
          prices.at(-1)!,
        ].map((price) => dollars.format(price))
      : ["1", "NYC ZIP rank", "100"]
  const polygons = []
  for (const area of areas) {
    const value = values[area.zip]
    if (value == null) continue
    const fraction = ranks.get(value)! / 100
    const color = `rgb(${Math.round(225 - 218 * fraction)},${Math.round(246 - 157 * fraction)},${Math.round(240 - 133 * fraction)})`
    polygons.push({ ...area, color })
  }
  return {
    label: labels[measure],
    scale,
    month: month(data),
    surface: { polygons },
    inspect({ longitude, latitude }: Position) {
      const area = areas.find((a) => containsMapPoint(a, longitude, latitude))
      if (!area) return
      const box = detail(data, area.zip)
      const value = values[area.zip]
      const rank = document.createElement("p")
      rank.textContent = `${labels[measure]}: ${value == null ? "unavailable" : `${ranks.get(value)}/100 across ${population} NYC ZIPs`}`
      box.append(rank)
      return box
    },
  }
}
