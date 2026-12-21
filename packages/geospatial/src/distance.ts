import { Schema } from "effect"
import geodesic from "geographiclib-geodesic"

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

/** Unrounded WGS84 surface distance in meters for inclusive radius comparisons. */
export function distanceMeters({ origin, destination }: typeof DistanceRequest.Type): number {
  const inverse = geodesic.Geodesic.WGS84.Inverse(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
  )
  if (inverse.s12 === undefined || !Number.isFinite(inverse.s12)) {
    throw new RangeError("WGS84 distance unavailable for coordinates")
  }
  return inverse.s12
}
