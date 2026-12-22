import type { D1Database } from "@cloudflare/workers-types"
import { distanceMeters } from "@yurrnyc/geospatial"

type Group = [number, number, string[]]
type Cell = [string, Group[]]

/** Fixed NYC fixture and immutable row ordering; offsets are only valid on this release. */
export default {
  async fetch(request: Request, env: { BENCH_SECRET: string; INDEX: D1Database }) {
    if (
      !env.BENCH_SECRET ||
      request.method !== "POST" ||
      request.headers.get("authorization") !== `Bearer ${env.BENCH_SECRET}`
    )
      return new Response(null, { status: 404 })
    const path = new URL(request.url).pathname
    const db = env.INDEX
    if (path === "/init") {
      await db.exec(
        "CREATE TABLE IF NOT EXISTS cells (key TEXT PRIMARY KEY, payload TEXT NOT NULL)",
      )
      return Response.json({ ok: true })
    }
    if (path === "/seed") {
      const cells = (await request.json()) as Cell[]
      const insert = db.prepare("INSERT OR REPLACE INTO cells VALUES (?,?)")
      await db.batch(cells.map(([key, groups]) => insert.bind(key, JSON.stringify(groups))))
      return Response.json({ ok: true })
    }
    if (path !== "/query") return new Response(null, { status: 404 })
    const { latitude, longitude, radius, offset, mode } = (await request.json()) as {
      latitude: number
      longitude: number
      radius: number
      offset: number
      mode: "summary" | "page" | "all"
    }
    if (
      ![100, 250, 500].includes(radius) ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < 40.45 ||
      latitude > 40.95 ||
      longitude < -74.3 ||
      longitude > -73.65 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !["summary", "page", "all"].includes(mode)
    )
      return new Response(null, { status: 400 })
    const dy = radius / 110000,
      dx = radius / 83000
    const keys: string[] = []
    for (let y = Math.floor((latitude - dy) * 200); y <= Math.floor((latitude + dy) * 200); y++) {
      for (let x = Math.floor((longitude - dx) * 200); x <= Math.floor((longitude + dx) * 200); x++)
        keys.push(`${y}:${x}`)
    }
    const result = await db
      .prepare(
        `SELECT payload FROM cells WHERE key IN (${keys.map(() => "?").join(",")}) ORDER BY key`,
      )
      .bind(...keys)
      .all<{ payload: string }>()
    let count = 0,
      checks = 0
    const ids: string[] = []
    for (const row of result.results) {
      for (const [lat, lon, events] of JSON.parse(row.payload) as Group[]) {
        if (Math.abs(lat - latitude) > dy || Math.abs(lon - longitude) > dx) continue
        checks++
        if (
          distanceMeters({
            origin: { latitude, longitude },
            destination: { latitude: lat, longitude: lon },
          }) > radius
        )
          continue
        if (mode === "all") ids.push(...events)
        if (mode === "page" && ids.length < 250 && count + events.length > offset) {
          const start = Math.max(0, offset - count)
          ids.push(...events.slice(start, start + 250 - ids.length))
        }
        count += events.length
      }
    }
    return Response.json({
      count,
      ids,
      checks,
      rowsRead: result.meta.rows_read,
      sqlMs: result.meta.duration,
      next: mode === "page" && offset + ids.length < count ? offset + ids.length : null,
    })
  },
}
