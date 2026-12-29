import type { MapEvidence } from "./investigation-map"

function contains(ring: [number, number][], x: number, y: number) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i]!,
      [c, d] = ring[j]!
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside
  }
  return inside
}

/** Resolve a survey anchor to one tax lot for both mesh tinting and picking.
 * The spatial index is rebuilt on overlay changes, never per animation frame. */
export function buildingParcelIndex(parcels: MapEvidence[]) {
  const cells = new Map<number, MapEvidence[]>()
  const cell = (v: number) => Math.floor(v * 1000)
  const key = (x: number, y: number) => x * 100000 + y
  for (const parcel of parcels) {
    if (!parcel.lots) continue
    let west = Infinity,
      south = Infinity,
      east = -Infinity,
      north = -Infinity
    for (const poly of parcel.lots)
      for (const [x, y] of poly[0] ?? []) {
        west = Math.min(west, x)
        east = Math.max(east, x)
        south = Math.min(south, y)
        north = Math.max(north, y)
      }
    for (let x = cell(west); x <= cell(east); x++)
      for (let y = cell(south); y <= cell(north); y++) {
        const id = key(x, y)
        const bucket = cells.get(id)
        if (bucket) bucket.push(parcel)
        else cells.set(id, [parcel])
      }
  }
  return (x: number, y: number) => {
    let match: MapEvidence | undefined
    const candidates = cells.get(key(cell(x), cell(y)))
    if (!candidates) return
    for (const lot of candidates) {
      if (
        !lot.lots?.some(
          (poly) =>
            poly[0] &&
            contains(poly[0], x, y) &&
            !poly.some((ring, i) => i > 0 && contains(ring, x, y)),
        )
      )
        continue
      if (match) return
      match = lot
    }
    return match
  }
}
