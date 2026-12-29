/** StreetEasy monthly asking rent cuts, in report column order. */
export const rentBedrooms = {
  neighborhood: "All sizes",
  studio: "Studio",
  oneBed: "1 bedroom",
  twoBed: "2 bedrooms",
  threePlus: "3+ bedrooms",
}

/** Missing values stay unshaded; the source median never includes smoothing. */
export type RentArea = { name: string; borough: string; medians: (number | null)[] }

/** Neighborhood IDs and each bedroom's color raster use the same Mercator grid. */
export type RentRelease = {
  month: string
  width: number
  height: number
  bounds: [number, number, number, number]
  areas: RentArea[]
}

/** Project latitude to degrees on the same Mercator grid as both renderers. */
export const rentMercator = (lat: number) =>
  (Math.asinh(Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI

/** Diffuse only through four connected cells with data and a verified shared land edge. */
export function blendBoundaryRents(
  ids: Uint8Array,
  width: number,
  prices: number[],
  adjacent: Set<number>[],
  steps = 48,
) {
  let current = Float32Array.from(ids, (id) => prices[id] ?? 0)
  let next = current.slice()
  const links = new Uint8Array(ids.length)
  const active: number[] = []
  const offsets = [-1, 1, -width, width]
  for (let i = 0; i < ids.length; i++) {
    if (!current[i]) continue
    const id = ids[i]!
    let mask = 0
    for (const [k, offset] of offsets.entries()) {
      if ((k === 0 && i % width === 0) || (k === 1 && i % width === width - 1)) continue
      const j = i + offset,
        other = ids[j]!
      if (current[j] && (other === id || adjacent[id]?.has(other))) mask |= 1 << k
    }
    links[i] = mask
    active.push(i)
  }
  for (let step = 0; step < steps; step++) {
    for (const i of active) {
      const mask = links[i]!,
        v = current[i]!
      const delta =
        (mask & 1 ? current[i - 1]! - v : 0) +
        (mask & 2 ? current[i + 1]! - v : 0) +
        (mask & 4 ? current[i - width]! - v : 0) +
        (mask & 8 ? current[i + width]! - v : 0)
      next[i] = v + delta / 5
    }
    ;[current, next] = [next, current]
  }
  return current
}
