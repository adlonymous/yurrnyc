/** Monthly ZIP observations from the same Zillow release, oldest first. Nulls are unpublished. */
export type ZipMarket = { rent?: (number | null)[]; home?: (number | null)[] }
/** Census 2020 ZIP Code Tabulation Area, in longitude/latitude order. */
export type ZipPolygon = {
  zip: string
  rings: [number, number][][]
  bounds: [number, number, number, number]
}
/** Keep the source digests and effective dates with each local market snapshot. */
export type ZillowRelease = {
  dates: string[]
  sources: Record<string, { url: string; sha256: string }>
  markets: Record<string, ZipMarket>
}
/** Only compare the same calendar month a full year apart. */
export function marketChange(series?: (number | null)[]) {
  const now = series?.at(-1),
    then = series?.at(-13)
  return now && then ? 100 * (now / then - 1) : null
}
/** Equal weights per published NYC ZIP, including ZIPs without a Census polygon. */
export function zipMarketRanks(values: Record<string, number | null>) {
  const sorted = Object.values(values)
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b)
  const ranks = new Map<number, number>()
  for (let i = 0; i < sorted.length;) {
    let end = i + 1
    while (end < sorted.length && sorted[end] === sorted[i]) end++
    ranks.set(sorted[i]!, Math.ceil((100 * (i + end)) / (2 * sorted.length)))
    i = end
  }
  return { ranks, population: sorted.length }
}
