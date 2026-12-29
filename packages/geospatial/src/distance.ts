import { Schema } from "effect"
export { distanceMeters } from "./distance-meters.ts"

/** WGS84 decimal degrees, with named axes to avoid reversed GeoJSON coordinate order. */
export const GeographicPoint = Schema.Struct({
  latitude: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  longitude: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
})

/** Distance request shared by the API and offline replay. */
export const DistanceRequest = Schema.Struct({
  origin: GeographicPoint,
  destination: GeographicPoint,
})
