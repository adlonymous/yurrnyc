import { distanceMeters } from "@yurrnyc/geospatial"
import type { D1Database, R2Bucket } from "@cloudflare/workers-types"

type Point = { latitude: number; longitude: number }
type Row = Point & { id: string }
type Cell = { key: string; south: number; north: number; west: number; east: number }
type Bindings = { DATA: R2Bucket; INDEX: D1Database }

/** Local benchmark only. Each partition is one of the five fixed NYC study areas. */
export default {
  async fetch(request: Request, env: Bindings) {
    const { strategy, bin, latitude, longitude, radius } = (await request.json()) as Point & {
      strategy: "scan" | "box" | "grouped" | "h3" | "d1"
      bin: string
      radius: number
    }
    // Conservative bounds for 100–500 m searches at the NYC fixture latitudes.
    const south = latitude - radius / 110000,
      north = latitude + radius / 110000
    const west = longitude - radius / 83000,
      east = longitude + radius / 83000
    let gets = 0,
      bytes = 0,
      rowsRead = 0
    async function read<T>(key: string) {
      const object = await env.DATA.get(key)
      if (!object) throw new Error(`Missing benchmark object: ${key}`)
      gets++
      bytes += object.size
      return object.json<T>()
    }
    let rows: (Row | (Point & { ids: string[] }))[]
    if (strategy === "d1") {
      const response = await env.INDEX.prepare(
        "SELECT id, latitude, longitude FROM events WHERE bin=? AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?",
      )
        .bind(bin, south, north, west, east)
        .all<Row>()
      rowsRead = response.meta.rows_read
      rows = response.results
    } else if (strategy === "h3") {
      const cells = await read<Cell[]>(`${bin}/manifest`)
      const selected = cells.filter(
        (c) => c.north >= south && c.south <= north && c.west <= east && c.east >= west,
      )
      rows = (await Promise.all(selected.map((c) => read<Row[]>(c.key)))).flat()
    } else if (strategy === "grouped") {
      rows = await read<(Point & { ids: string[] })[]>(`${bin}/grouped`)
    } else {
      rows = await read<Row[]>(`${bin}/full`)
    }
    let checks = 0
    const ids: string[] = []
    for (const row of rows) {
      if (
        strategy !== "scan" &&
        (row.latitude < south ||
          row.latitude > north ||
          row.longitude < west ||
          row.longitude > east)
      )
        continue
      checks++
      if (distanceMeters({ origin: { latitude, longitude }, destination: row }) <= radius) {
        if ("ids" in row) ids.push(...row.ids)
        else ids.push(row.id)
      }
    }
    return Response.json({ ids, gets, bytes, rowsRead, checks })
  },
}
