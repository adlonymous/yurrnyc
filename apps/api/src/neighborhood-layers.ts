/** Each neighborhood layer has an independent revision and coverage window. */
export const neighborhoodLayers = [
  "construction",
  "roadwork",
  "parking",
  "transit",
  "recreation",
  "amenities",
  "incidents",
] as const
export type NeighborhoodLayer = (typeof neighborhoodLayers)[number]
export type NeighborhoodRecord = {
  latitude: number
  longitude: number
  source: string
  sourceId: string
  title: string
  detail: string
  date?: string
}
export type NeighborhoodManifest = {
  rows: number
  sha256: string
  retrievedAt: string
  sources: { id: string; url: string; attribution: string }[]
  limitations: string[]
  fromInclusive?: string
  toExclusive?: string
}
