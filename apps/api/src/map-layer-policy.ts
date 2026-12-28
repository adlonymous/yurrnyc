import type { MapLayer } from "./map-layers"

type LayerPolicy =
  | { geometry: "route"; measure: "bus-routes" | "subway-services" }
  | { geometry: "area"; measure: "request-density" | "report-density" }
  | { geometry: "footprint"; measure: "distinct-complaints" | "distinct-violations" }
  | { geometry: "tax-lot"; measure: "inspection-results" }
  | { geometry: "site"; measure: "permit-issuances" }
  | {
      geometry: "street"
      measure:
        | "requests"
        | "authorizations"
        | "posted-signs"
        | "bike-lanes"
        | "bus-lanes"
        | "metered-curbs"
    }
  | {
      geometry: "destination"
      measure:
        | "entrances"
        | "service-locations"
        | "boarding-stops"
        | "park-sites"
        | "places-by-category"
        | "bike-share"
        | "scheduled-departures"
    }

/** Target map layer policy v1. Existing density tiles require migration before rendering by geometry. */
export const mapLayerPolicy = {
  firehouses: { geometry: "destination", measure: "service-locations" },
  precincts: { geometry: "destination", measure: "service-locations" },
  hospitals: { geometry: "destination", measure: "service-locations" },
  emergency: { geometry: "destination", measure: "service-locations" },
  clinics: { geometry: "destination", measure: "service-locations" },
  bikeLanes: { geometry: "street", measure: "bike-lanes" },
  busLanes: { geometry: "street", measure: "bus-lanes" },
  meterZones: { geometry: "street", measure: "metered-curbs" },
  citiBike: { geometry: "destination", measure: "bike-share" },
  baseball: { geometry: "destination", measure: "park-sites" },
  basketball: { geometry: "destination", measure: "park-sites" },
  bocce: { geometry: "destination", measure: "park-sites" },
  cricket: { geometry: "destination", measure: "park-sites" },
  flagFootball: { geometry: "destination", measure: "park-sites" },
  football: { geometry: "destination", measure: "park-sites" },
  handball: { geometry: "destination", measure: "park-sites" },
  hockey: { geometry: "destination", measure: "park-sites" },
  multiPurpose: { geometry: "destination", measure: "park-sites" },
  netball: { geometry: "destination", measure: "park-sites" },
  rugby: { geometry: "destination", measure: "park-sites" },
  soccer: { geometry: "destination", measure: "park-sites" },
  softball: { geometry: "destination", measure: "park-sites" },
  track: { geometry: "destination", measure: "park-sites" },
  tennis: { geometry: "destination", measure: "park-sites" },
  pickleball: { geometry: "destination", measure: "park-sites" },
  volleyball: { geometry: "destination", measure: "park-sites" },
  noise: { geometry: "area", measure: "request-density" },
  sanitation: { geometry: "area", measure: "request-density" },
  illegal_parking: { geometry: "area", measure: "request-density" },
  incidents: { geometry: "area", measure: "report-density" },
  complaints: { geometry: "footprint", measure: "distinct-complaints" },
  violations: { geometry: "footprint", measure: "distinct-violations" },
  rodents: { geometry: "tax-lot", measure: "inspection-results" },
  construction: { geometry: "site", measure: "permit-issuances" },
  street_conditions: { geometry: "street", measure: "requests" },
  roadwork: { geometry: "street", measure: "authorizations" },
  parking: { geometry: "street", measure: "posted-signs" },
  transit: { geometry: "destination", measure: "entrances" },
  bus: { geometry: "destination", measure: "boarding-stops" },
  busRoutes: { geometry: "route", measure: "bus-routes" },
  subwayRoutes: { geometry: "route", measure: "subway-services" },
  recreation: { geometry: "destination", measure: "park-sites" },
  amenities: { geometry: "destination", measure: "places-by-category" },
} as const satisfies Record<MapLayer, LayerPolicy>
