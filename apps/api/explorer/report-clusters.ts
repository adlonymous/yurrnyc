import type { Position } from "./investigation-map"

/** Group nearby records at screen scale. Keep anchors at actual report locations as the map pans. */
export function clusterReports<T extends { location: Position }>(
  records: T[],
  worldPixels: number,
) {
  type Cluster = { location: Position; items: T[]; x: number; y: number }
  const bins = new Map<string, Cluster[]>()
  const clusters: Cluster[] = []
  for (const item of records) {
    const { latitude, longitude } = item.location
    const x = (longitude / 360) * worldPixels
    const y = (Math.asinh(Math.tan((latitude * Math.PI) / 180)) * worldPixels) / (2 * Math.PI)
    const spacing = 76
    const col = Math.floor(x / spacing),
      row = Math.floor(y / spacing)
    let nearest: Cluster | undefined
    let distance = spacing
    for (let i = col - 1; i <= col + 1; i++)
      for (let j = row - 1; j <= row + 1; j++) {
        const cell = bins.get(`${i},${j}`)
        if (!cell) continue
        for (const candidate of cell) {
          const d = Math.hypot(x - candidate.x, y - candidate.y)
          if (d < distance) {
            distance = d
            nearest = candidate
          }
        }
      }
    if (!nearest) {
      nearest = { location: item.location, x, y, items: [] }
      clusters.push(nearest)
      const key = `${col},${row}`
      const cell = bins.get(key) ?? []
      cell.push(nearest)
      bins.set(key, cell)
    }
    nearest.items.push(item)
  }
  return clusters
}
