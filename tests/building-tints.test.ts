import { expect, test } from "vitest"
import { buildingParcelIndex } from "../apps/api/explorer/building-tints"
import type { MapEvidence } from "../apps/api/explorer/investigation-map"

function square(x: number, y: number, size: number): [number, number][] {
  return [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
    [x, y],
  ]
}

test("building anchors use a unique lot across cells, holes and separate pieces", () => {
  const lot: MapEvidence = {
    lots: [
      [square(-73.962, 40.64, 0.003), square(-73.961, 40.641, 0.001)],
      [square(-73.95, 40.65, 0.001)],
    ],
    at: { latitude: 40.64, longitude: -73.962 },
    radius: 0,
    weight: 1,
    color: "#008080",
    popup: () => document.createElement("div"),
  }
  const resolve = buildingParcelIndex([lot])
  expect(resolve(-73.9615, 40.6405)).toBe(lot)
  expect(resolve(-73.9595, 40.6425)).toBe(lot)
  expect(resolve(-73.9605, 40.6415)).toBeUndefined()
  expect(resolve(-73.9495, 40.6505)).toBe(lot)
  expect(resolve(-73.955, 40.645)).toBeUndefined()
  expect(buildingParcelIndex([lot, { ...lot }])(-73.9615, 40.6405)).toBeUndefined()
})
