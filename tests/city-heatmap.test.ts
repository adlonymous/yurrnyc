import { expect, it } from "vitest"
import { rankHeatPixels } from "../apps/api/explorer/city-heatmap"

it("excludes empty samples and ranks equal densities together", () => {
  const samples = Float32Array.from([0, ...Array.from({ length: 100 }, (_, i) => i + 1), 0])
  expect([...rankHeatPixels(samples)]).toEqual([...samples])
  expect([...rankHeatPixels(Float32Array.of(0, 4, 4, 0))]).toEqual([0, 51, 51, 0])
  expect([...rankHeatPixels(Float32Array.of(0, 0))]).toEqual([0, 0])
})
