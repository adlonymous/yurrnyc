import { expect, it } from "vitest"
import { clusterReports } from "../apps/api/explorer/report-clusters"

it("splits close locations on zoom, retaining each report exactly once", () => {
  const records = [-73.96, -73.96, -73.9605, -73.98].map((longitude, id) => ({
    id,
    location: { latitude: 40.65, longitude },
  }))
  const groups = clusterReports(records, 256 * 2 ** 16)
  expect(groups.map((g) => g.items.length)).toEqual([3, 1])
  expect(groups.flatMap((g) => g.items)).toEqual(records)
  expect(clusterReports(records, 256 * 2 ** 19).map((g) => g.items.length)).toEqual([2, 1, 1])
  expect(clusterReports([], 1024)).toEqual([])
})
