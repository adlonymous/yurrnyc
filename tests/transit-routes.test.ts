import { expect, it } from "vitest"
import { mergeRoutePaths } from "../apps/api/src/transit-routes"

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
