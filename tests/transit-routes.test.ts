import { expect, it } from "vitest"
import { mergeRoutePaths } from "../apps/api/src/transit-routes"
import { stopServices } from "../apps/api/explorer/route-overlay"

it("uses stop-specific service codes and distinguishes the three S shuttles", () => {
  expect(stopServices("bus", "100014", "Bx25, Bx26")).toEqual(["Bx25", "Bx26"])
  expect(stopServices("bus", "901805", "T464 (shuttle)")).toEqual(["T464"])
  expect(stopServices("transit", "42:entrance", "Stair · B Q S")).toEqual(["B", "Q", "SF"])
  expect(stopServices("transit", "469:entrance", "4 5 6 7 S")).toEqual(["4", "5", "6", "7", "ST"])
  expect(stopServices("transit", "203:entrance", "A S")).toEqual(["A", "SR"])
  expect(stopServices("transit", "unknown", "S")).toEqual([])
})

it("shares reversed MTA segments without carrying routes past the junction or bridging gaps", () => {
  const paths = mergeRoutePaths([
    {
      service: "B35",
      points: [
        [1, 1],
        [2, 2],
        [3, 3],
      ],
    },
    {
      service: "B35",
      points: [
        [1, 1],
        [2, 2],
        [3, 3],
      ],
    },
    {
      service: "B41",
      points: [
        [3, 3],
        [2, 2],
        [2, 1],
      ],
    },
    {
      service: "B41",
      points: [
        [5, 5],
        [6, 6],
        [7, 7],
      ],
    },
  ])
  expect(paths).toHaveLength(4)
  expect(paths.find((path) => path.services.length > 1)).toEqual({
    services: ["B35", "B41"],
    points: [
      [2, 2],
      [3, 3],
    ],
  })
  expect(paths.at(-1)?.points).toEqual([
    [5, 5],
    [6, 6],
    [7, 7],
  ])
})
