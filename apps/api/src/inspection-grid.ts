const cellsPerDegree = 200

/** NYC inspection grid shared by snapshot ingestion and spatial lookup. */
export function inspectionCell(latitude: number, longitude: number) {
  return `${Math.floor(latitude * cellsPerDegree)}:${Math.floor(longitude * cellsPerDegree)}`
}

/** Conservative degree bounds for the study rectangle at 100–500 meters. */
export function inspectionSearchCells(latitude: number, longitude: number, radiusMeters: number) {
  const dy = radiusMeters / 110000,
    dx = radiusMeters / 83000
  const keys: string[] = []
  for (
    let y = Math.floor((latitude - dy) * cellsPerDegree);
    y <= Math.floor((latitude + dy) * cellsPerDegree);
    y++
  ) {
    for (
      let x = Math.floor((longitude - dx) * cellsPerDegree);
      x <= Math.floor((longitude + dx) * cellsPerDegree);
      x++
    )
      keys.push(`${y}:${x}`)
  }
  return { dy, dx, keys }
}

/** NYC study rectangle; source coordinates outside it are excluded upstream. */
export function inInspectionBounds(latitude: number, longitude: number) {
  return latitude >= 40.45 && latitude <= 40.95 && longitude >= -74.3 && longitude <= -73.65
}

/** DOHMH result labels include interventions as well as inspection findings. */
export function inspectionResultCounts() {
  return {
    "Bait applied": 0,
    "Cleanup done": 0,
    "Failed for Other Reason": 0,
    "Failed for Rat Activity": 0,
    "Failed for Rat Activity and Other Reason": 0,
    "Monitoring visit": 0,
    Passed: 0,
    "Stoppage done": 0,
  }
}

/** Exact result values from NYC Open Data p937-wjvj. */
export type InspectionResult = keyof ReturnType<typeof inspectionResultCounts>

/** Source times are NYC local; the frozen v1 extract has no result column. */
export type InspectionGroup = [
  latitude: number,
  longitude: number,
  events: [id: string, inspectedAt: string, result?: InspectionResult][],
]

/** Reject normalized invalid dates such as February 30. */
export function validInspectionDate(date: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date)
  )
}
