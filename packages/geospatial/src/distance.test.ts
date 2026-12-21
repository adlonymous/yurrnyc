import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import * as fc from "fast-check"
import { expect } from "vitest"
import { distanceMeters, GeographicPoint } from "./distance"

const coordinate = (limit: number) => fc.double({ min: -limit, max: limit, noNaN: true })
const point = fc.record({ latitude: coordinate(90), longitude: coordinate(180) })

it.effect("accepts boundary coordinates and rejects invalid axes", () =>
  Effect.gen(function* () {
    const decode = Schema.decodeUnknownEffect(GeographicPoint)
    const boundary = { latitude: 90, longitude: -180 }
    expect(yield* decode(boundary)).toEqual(boundary)
    for (const invalid of [
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: 181 },
      { latitude: "40", longitude: 0 },
      {},
    ]) {
      expect(yield* Effect.isFailure(decode(invalid))).toBe(true)
    }
  }),
)

it("WGS84 distances are symmetric, nonnegative and zero at the origin", () => {
  fc.assert(
    fc.property(point, point, (origin, destination) => {
      const meters = distanceMeters({ origin, destination })
      expect(meters).toBeGreaterThanOrEqual(0)
      expect(meters).toBeCloseTo(distanceMeters({ origin: destination, destination: origin }), 6)
      expect(distanceMeters({ origin, destination: origin })).toBe(0)
    }),
    { seed: 20261221, numRuns: 300 },
  )
})

it("uses the short path across the antimeridian", () => {
  expect(
    distanceMeters({
      origin: { latitude: 0, longitude: 179.9 },
      destination: { latitude: 0, longitude: -179.9 },
    }),
  ).toBeCloseTo(22263.898, 2)
})
