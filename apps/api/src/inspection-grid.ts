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

/** Source event times are local NYC timestamps without a UTC offset. */
export type InspectionGroup = [
  latitude: number,
  longitude: number,
  events: [id: string, inspectedAt: string][],
]

/** Reject normalized invalid dates such as February 30. */
export function validInspectionDate(date: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date)
  )
}
