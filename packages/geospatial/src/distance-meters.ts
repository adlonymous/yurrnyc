import geodesic from "geographiclib-geodesic"
import type { DistanceRequest } from "./distance"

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
