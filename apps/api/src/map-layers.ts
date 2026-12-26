/** Layer names are shared between the offline tile builder, URL and map controls. */
export const mapLayers = {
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
  recreation: ["Parks & recreation", "#316613", "B"],
  amenities: ["Everyday essentials", "#a81b67", "A"],
  incidents: ["Reported incidents", "#5a4850", "I"],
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
