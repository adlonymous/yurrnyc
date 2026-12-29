import { serviceLayers } from "./service-locations.ts"

/** Facility types share one NYC Parks dataset and one multi-select filter. */
export const facilityLayers = {
  baseball: ["Baseball", "#245890", "BS"],
  basketball: ["Basketball", "#ba4508", "BK"],
  bocce: ["Bocce", "#687521", "BC"],
  cricket: ["Cricket", "#087754", "CR"],
  flagFootball: ["Flag football", "#904b89", "FF"],
  football: ["Football", "#88422a", "FB"],
  handball: ["Handball", "#11697c", "HB"],
  hockey: ["Hockey", "#34568d", "HK"],
  multiPurpose: ["Multi-purpose play area", "#4d7246", "MP"],
  netball: ["Netball", "#9e3d61", "NB"],
  pickleball: ["Pickleball", "#306ea3", "PK"],
  rugby: ["Rugby", "#67488e", "RG"],
  soccer: ["Soccer", "#00764e", "SC"],
  softball: ["Softball", "#916109", "SB"],
  tennis: ["Tennis", "#517427", "TN"],
  track: ["Track", "#a33f32", "TR"],
  volleyball: ["Volleyball", "#b13173", "VB"],
} as const

/** Independent destination and street overlays built by build:mobility. */
export const mobilityLayers = {
  bikeLanes: ["Bike lanes", "#00784d", "BL"],
  busLanes: ["Dedicated bus lanes", "#5724c7", "BUS"],
  citiBike: ["Citi Bike", "#006ac1", "CB"],
  meterZones: ["Metered parking", "#6c429a", "$"],
  ...facilityLayers,
} as const

/** Layer names are shared between the offline tile builder, URL and map controls. */
export const mapLayers = {
  ...serviceLayers,
  ...mobilityLayers,
  noise: ["Noise", "#8635ad", "N"],
  sanitation: ["Sanitation", "#007847", "S"],
  street_conditions: ["Street & sidewalk", "#d52822", "T"],
  illegal_parking: ["Illegal parking", "#0057b8", "P"],
  rodents: ["Rodent inspections", "#965122", "R"],
  construction: ["Construction permits", "#b34100", "C"],
  roadwork: ["Street work", "#6946ab", "W"],
  parking: ["Parking signs", "#004689", "K"],
  transit: ["Subway entrances", "#145c6e", "M"],
  bus: ["Bus stops", "#a33700", "B"],
  busRoutes: ["Bus routes", "#bd4b0c", "B—"],
  subwayRoutes: ["Subway routes", "#004d99", "M—"],
  recreation: ["All parks & facilities", "#316613", "P"],
  amenities: ["Everyday essentials", "#a81b67", "A"],
  incidents: ["Crime reports", "#5a4850", "C"],
  complaints: ["HPD complaints", "#aa426c", "H"],
  violations: ["HPD violations", "#a52918", "V"],
} as const
export type MapLayer = keyof typeof mapLayers
export type LayerPoint = [
  latitude: number,
  longitude: number,
  date: string,
  title: string,
  source: string,
]
export type LayerCell = [y: number, x: number, ...monthlyCounts: number[]]
export type LayerInventory = Record<
  MapLayer,
  { snapshot: string; tiles: string[]; note: string; records: number }
>
/** Each detail tile contains 10 × 10 overview cells. */
export const cellsPerDegree = 400
export const tilesPerDegree = cellsPerDegree / 10
