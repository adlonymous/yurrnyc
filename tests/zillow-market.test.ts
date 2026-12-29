import { it, expect } from "vitest"
import { marketChange, zipMarketRanks } from "../apps/api/src/zillow-market"

it("requires a full year of endpoints and preserves flat and negative changes", () => {
  const months = Array(11).fill(null)
  expect(marketChange([2000, ...months, 1800])).toBeCloseTo(-10)
  expect(marketChange([2000, ...months, 2000])).toBe(0)
  expect(marketChange([null, ...months, 2000])).toBeNull()
  expect(marketChange([2000, 2100])).toBeNull()
})
it("ranks published ZIPs equally, with tied midpoints and no rank for missing data", () => {
  const { population, ranks } = zipMarketRanks({ a: -1, b: 0, c: 0, d: 10, e: null })
  expect(population).toBe(4)
  expect([...ranks]).toEqual([
    [-1, 13],
    [0, 50],
    [10, 88],
  ])
})
