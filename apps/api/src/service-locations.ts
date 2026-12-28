/** Public facility inventories are independent of the investigation date filter. */
export const serviceLayers = {
  firehouses: ["Fire stations", "#b52919", "FD"],
  precincts: ["Police stations", "#17458b", "PD"],
  hospitals: ["Hospitals", "#006b62", "H"],
  emergency: ["Emergency departments", "#ac124f", "ER"],
  clinics: ["Clinics", "#60449b", "CL"],
} as const
export type ServiceLayer = keyof typeof serviceLayers
export type ServiceLocation = {
  id: string
  name: string
  kind: string
  address: string
  phone: string
  latitude: number
  longitude: number
  coordinateSource: string
  emergency?: boolean
  page?: string
}
export type ServiceInventory = {
  retrieved: string
  snapshot: string
  sources: { name: string; url: string; hash: string }[]
  layers: Record<ServiceLayer, ServiceLocation[]>
  excluded: Record<ServiceLayer, number>
}
