import { it, expect } from "vitest"
import { blendBoundaryRents } from "../apps/api/src/streeteasy-rent"

const adjacent = [new Set<number>(), new Set([2]), new Set([1]), new Set<number>()]
const prices = [0, 2000, 4000, 9000]
it("softens a shared edge while preserving interior medians", () => {
  const field = blendBoundaryRents(
    Uint8Array.from({ length: 100 }, (_, i) => (i < 50 ? 1 : 2)),
    100,
    prices,
    adjacent,
  )
  expect(field[0]).toBe(2000)
  expect(field[49]).toBeGreaterThan(2800)
  expect(field[49]).toBeLessThan(3000)
  expect(field[50]).toBeGreaterThan(3000)
  expect(field[50]).toBeLessThan(3200)
  expect(field[99]).toBe(4000)
})
it("keeps water, missing observations, unshared edges and row boundaries separate", () => {
  expect([...blendBoundaryRents(Uint8Array.of(1, 0, 2, 3), 4, prices, adjacent)]).toEqual([
    2000, 0, 4000, 9000,
  ])
  expect([...blendBoundaryRents(Uint8Array.of(1, 3, 2), 3, [0, 2000, 4000, 0], adjacent)]).toEqual([
    2000, 0, 4000,
  ])
  expect([...blendBoundaryRents(Uint8Array.of(0, 1, 2, 0), 2, prices, adjacent)]).toEqual([
    0, 2000, 4000, 0,
  ])
})
