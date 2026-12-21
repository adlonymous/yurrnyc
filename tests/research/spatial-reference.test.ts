import { readFileSync } from "node:fs"
import { parse } from "csv-parse/sync"
import { describe, expect, it } from "vitest"
import { distanceMeters } from "@yurrnyc/geospatial"
import reference from "../../catalog/research/nyc-spatial-reference.json"

type WeightedPoint = {
  origin_bin: string
  latitude: string
  longitude: string
  row_count: string
  wgs84_meters: string
}
const rows: WeightedPoint[] = parse(readFileSync("catalog/research/nyc-spatial-points.csv"), {
  columns: true,
})

it("accounts for all five origins and 14,101 candidate rows", () => {
  expect(reference.origins).toHaveLength(5)
  expect(new Set(rows.map((r) => r.origin_bin))).toEqual(
    new Set(reference.origins.map((o) => o.bin)),
  )
  expect(rows).toHaveLength(2082)
  expect(rows.reduce((n, r) => n + Number(r.row_count), 0)).toBe(14101)
})

for (const origin of reference.origins) {
  describe(origin.borough, () => {
    const points = rows
      .filter((r) => r.origin_bin === origin.bin)
      .map((row) => ({
        meters: distanceMeters({
          origin,
          destination: { latitude: Number(row.latitude), longitude: Number(row.longitude) },
        }),
        expected: Number(row.wgs84_meters),
        weight: Number(row.row_count),
        key: `${row.latitude},${row.longitude}`,
      }))
    it("matches the independently computed distances to one micrometer", () => {
      expect(points.reduce((n, p) => n + p.weight, 0)).toBe(origin.candidates)
      expect(Math.max(...points.map((p) => Math.abs(p.meters - p.expected)))).toBeLessThan(0.000001)
    })
    it.each(origin.expected)(
      "matches membership at $radiusMeters meters",
      ({ radiusMeters, count }) => {
        const selected = points.filter((p) => p.meters <= radiusMeters)
        expect(selected.map((p) => p.key)).toEqual(
          points.filter((p) => p.expected <= radiusMeters).map((p) => p.key),
        )
        expect(selected.reduce((n, p) => n + p.weight, 0)).toBe(count)
      },
    )
  })
}
