import { rentBedrooms } from "./streeteasy-rent.ts"

/** StreetEasy report names match the master archive, including its sales and rental cuts. */
export const rentalCuts = ["All", "Studio", "OneBd", "TwoBd", "ThreePlusBd"]
export const saleCuts = ["All", "Coop", "Condo", "Sfr"]
export const saleTypes = ["All homes", "Co-op", "Condo", "House / townhouse"]
export const marketMetrics = {
  medianAskingRent: ["Monthly asking rent", "rent", "dollars", 1500, 7500],
  rentGrowth: ["Annual rent change", "rent", "percent", -0.2, 0.2],
  rentalInventory: ["Rental listings", "rent", "count", 0, 1000],
  inventoryGrowth: ["Annual inventory change", "rent", "percent", -1, 1],
  discountShare: ["Share with rent cuts", "rent", "percent", 0, 0.3],
  medianAskingPrice: ["Median asking price", "sale", "dollars", 0, 3000000],
  medianSalesPrice: ["Median sale price", "sale", "dollars", 0, 3000000],
  totalInventory: ["For-sale listings", "sale", "count", 0, 500],
  recordedSalesVolume: ["Recorded sales", "sale", "count", 0, 100],
  saleListRatio: ["Sale-to-list ratio", "sale", "percent", 0.8, 1.2],
  daysOnMarket: ["Median days on market", "sale", "days", 0, 180],
  priceCutShare: ["Share with price cuts", "sale", "percent", 0, 0.3],
} as const
export type MarketMetric = keyof typeof marketMetrics
/** The neighborhood window starts in January 2010. Broader indices have their own calendars. */
export function marketMonths(start: number, end: string) {
  const months: string[] = []
  for (let i = start * 12; i < 2100 * 12; i++) {
    const month = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
    if (month > end) break
    months.push(month)
  }
  return months
}
export const historyMonths = marketMonths(2010, "2026-11")
export type MarketReport = { months: string[]; rows: Record<string, (number | null)[]> }
/** City and borough keys cannot collide with a neighborhood of the same name. */
export const marketAreaKey = (borough: string, name: string) => `neighborhood:${borough}:${name}`
/** Preserve a real zero and require a positive prior-year denominator for changes. */
export function marketObservation(
  metric: MarketMetric,
  series: (number | null)[] | undefined,
  index: number,
) {
  const now = series?.[index]
  if (now == null || now < 0) return null
  if (metric !== "rentGrowth" && metric !== "inventoryGrowth") return now
  const prior = series?.[index - 12]
  return prior && prior > 0 ? now / prior - 1 : null
}
/** Existing rent links encode apartment size directly. Other reports use a separate cut. */
export function streetMetric(key: string): MarketMetric | undefined {
  if (Object.hasOwn(rentBedrooms, key)) return "medianAskingRent"
  return Object.hasOwn(marketMetrics, key) ? (key as MarketMetric) : undefined
}
export function marketReportName(metric: MarketMetric) {
  return metric === "rentGrowth"
    ? "medianAskingRent"
    : metric === "inventoryGrowth"
      ? "rentalInventory"
      : metric
}
