import { expect, it } from "vitest"
import { historyMonths, marketObservation, marketMonths } from "../apps/api/src/streeteasy-history"
import { parseMarketReport } from "../scripts/streeteasy-history"

it("keeps missing StreetEasy observations separate from zero inventory and borough totals", () => {
  const data = new TextEncoder().encode(
    "areaName,Borough,areaType,2010-01,2010-02\nBrooklyn,Brooklyn,borough,30,45\nFlatbush,Brooklyn,neighborhood,0,\n",
  )
  const { rows } = parseMarketReport(data, "rentalInventory", "2010-02")
  expect(rows["neighborhood:Brooklyn:Flatbush"]).toEqual([0, null])
  expect(rows["borough:Brooklyn"]).toEqual([30, 45])
  expect(() => parseMarketReport(data, "rentalInventory", "2010-03")).toThrow("calendar")
  expect(historyMonths.length).toBe(203)
})
it("retains separate index calendars and geographies", () => {
  const data = new TextEncoder().encode(
    "month,Brooklyn,Manhattan,NYC,Queens\n2007-01,,2500,1800,1650\n",
  )
  const { rows } = parseMarketReport(data, "rentalIndex", "2007-01")
  expect(rows["city:NYC"]).toEqual([1800])
  expect(rows["borough:Brooklyn"]).toEqual([null])
  expect(marketMonths(2005, "2026-11")).toHaveLength(263)
})
it("requires valid annual endpoints, ignores negative durations and keeps real declines", () => {
  const series = (prior: number | null, now: number) => [prior, ...Array(11).fill(null), now]
  expect(marketObservation("rentGrowth", series(3200, 3399), 12)).toBeCloseTo(0.0621875)
  expect(marketObservation("inventoryGrowth", series(12, 0), 12)).toBe(-1)
  expect(marketObservation("inventoryGrowth", series(0, 25), 12)).toBeNull()
  expect(marketObservation("rentGrowth", series(null, 2500), 12)).toBeNull()
  expect(marketObservation("daysOnMarket", [-1], 0)).toBeNull()
})
