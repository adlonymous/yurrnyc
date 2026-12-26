/** Longitude and latitude in decimal degrees, as published by MTA. */
export type RouteCoordinate = [number, number]
/** A run of segments with identical service coverage, in either direction. */
export type RoutePath = { services: string[]; points: RouteCoordinate[] }
/** Indexed service labels and their published paths. */
export type RouteNetwork = { names: Record<string, string>; paths: RoutePath[] }

/** Combine coincident route variants without connecting disjoint parts or inventing paths. */
export function mergeRoutePaths(
  lines: { service: string; points: RouteCoordinate[] }[],
): RoutePath[] {
  type Edge = { a: string; b: string; services: Set<string>; used: boolean }
  const nodes = new Map<string, { point: RouteCoordinate; edges: Edge[] }>()
  const edges = new Map<string, Edge>()
  for (const { service, points } of lines) {
    let last = ""
    for (const [lng, lat] of points) {
      if (!Number.isFinite(lng + lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90)
        throw new Error("Invalid MTA route position")
      const point: RouteCoordinate = [+lng.toFixed(6), +lat.toFixed(6)]
      const id = point.join(",")
      if (!nodes.has(id)) nodes.set(id, { point, edges: [] })
      if (last && id !== last) {
        const key = id < last ? `${id}:${last}` : `${last}:${id}`
        let edge = edges.get(key)
        if (!edge) {
          edge = { a: last, b: id, services: new Set(), used: false }
          edges.set(key, edge)
          nodes.get(last)!.edges.push(edge)
          nodes.get(id)!.edges.push(edge)
        }
        edge.services.add(service)
      }
      last = id
    }
  }
  const paths: RoutePath[] = []
  for (const edge of edges.values()) {
    if (edge.used) continue
    edge.used = true
    const services = [...edge.services].sort()
    function walk(id: string) {
      const result: RouteCoordinate[] = []
      while (true) {
        const node = nodes.get(id)!
        result.push(node.point)
        if (node.edges.length !== 2 || result.length >= 256) break
        const next = node.edges.find((e) => !e.used)
        if (
          !next ||
          next.services.size !== services.length ||
          !services.every((s) => next.services.has(s))
        )
          break
        next.used = true
        id = next.a === id ? next.b : next.a
      }
      return result
    }
    paths.push({ services, points: [...walk(edge.a).reverse(), ...walk(edge.b)] })
  }
  return paths
}
