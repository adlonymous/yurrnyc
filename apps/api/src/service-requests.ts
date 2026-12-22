/** Explicit agency and type pairs prevent housing reports entering neighborhood counts. */
export const serviceRequestTypes = [
  {
    topic: "noise",
    agency: "NYPD",
    types: [
      "Noise - Residential",
      "Noise - Street/Sidewalk",
      "Noise - Commercial",
      "Noise - Vehicle",
      "Noise - Park",
      "Noise - House of Worship",
    ],
  },
  { topic: "noise", agency: "EDC", types: ["Noise - Helicopter"] },
  { topic: "noise", agency: "DEP", types: ["Noise"] },
  { topic: "illegal_parking", agency: "NYPD", types: ["Illegal Parking"] },
  { topic: "street_conditions", agency: "DOT", types: ["Street Condition", "Sidewalk Condition"] },
  {
    topic: "sanitation",
    agency: "DSNY",
    types: [
      "Dirty Condition",
      "Illegal Dumping",
      "Missed Collection",
      "Residential Disposal Complaint",
      "Commercial Disposal Complaint",
      "Litter Basket Complaint",
      "Dumpster Complaint",
      "Street Sweeping Complaint",
    ],
  },
] as const

/** A service request is a report, with the agency status captured at extraction. */
export type ServiceRequest = {
  sourceId: string
  createdAt: string
  agency: string
  complaintType: string
  status: string
  topic: (typeof serviceRequestTypes)[number]["topic"]
}

/** Shared coordinate groups retain each distinct 311 request even at the same time. */
export type ServiceRequestGroup = [latitude: number, longitude: number, requests: ServiceRequest[]]
