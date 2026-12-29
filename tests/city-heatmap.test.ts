import { expect, it } from "vitest"
import { heatmapBlendColor, rankHeatPixels } from "../apps/api/explorer/city-heatmap"

it("keeps the two rank axes distinct and blends continuously toward navy", () => {
  expect(heatmapBlendColor(100, 1)).toEqual([142, 74, 191])
  expect(heatmapBlendColor(1, 100)).toEqual([15, 158, 123])
  expect(heatmapBlendColor(100, 100)).toEqual([34, 32, 86])
  expect(heatmapBlendColor(50, 50)).toEqual([109, 127, 160])
})

it("excludes empty samples and ranks equal densities together", () => {
  const samples = Float32Array.from([0, ...Array.from({ length: 100 }, (_, i) => i + 1), 0])
  expect([...rankHeatPixels(samples)]).toEqual([...samples])
  expect([...rankHeatPixels(Float32Array.of(0, 4, 4, 0))]).toEqual([0, 51, 51, 0])
  expect([...rankHeatPixels(Float32Array.of(0, 0))]).toEqual([0, 0])
})
