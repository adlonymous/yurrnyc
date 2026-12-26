import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { mergeRoutePaths, type RouteCoordinate } from "../apps/api/src/transit-routes.ts"

const sources = {
  busRoutes: {
    dataset: "bzwk-3hb4",
    snapshot: "28297376210038e77ce73e460eea3326c48811e7e2c6e80f0ac37dc745e7da2f",
    note: "MTA bus shapes · Nov 16, 2026 – Jan 2, 2027. Includes limited, school and shuttle variants. Check current service.",
  },
  subwayRoutes: {
    dataset: "s692-irgq",
    snapshot: "7001f619f42a139d58948979b6ebc6555e4485014d9d0fbe1d430e6d75b8fb72",
    note: "MTA subway and Staten Island Railway service lines · Dec 2025. Service may vary by time and direction.",
  },
}
/** Build separate self-hosted route files, retaining all parts of each MTA service. */
export async function buildTransitRoutes(dir: string, id: keyof typeof sources) {
  const { dataset, snapshot, note } = sources[id]
  const bus = id === "busRoutes"
  const params = new URLSearchParams(
    bus
      ? {
          $select:
            "route_short_name,route_long_name,shape_id,route_color,geometry,trip_type,is_shuttle",
          $where: "valid_from='2026-11-16T00:00:00.000'",
          $order: "shape_id,:id",
          $limit: "50000",
        }
      : { $select: "objectid,service_name,service,geometry", $order: "objectid", $limit: "50000" },
  )
  const url = `https://data.ny.gov/resource/${dataset}.json?${params}`
  const local = process.env.MTA_ROUTE_INPUTS
  const raw = local
    ? readFileSync(`${local}/${dataset}.json`)
    : Buffer.from(await (await fetch(url)).arrayBuffer())
  if (createHash("sha256").update(raw).digest("hex") !== snapshot)
    throw new Error(`MTA route snapshot changed: ${dataset}`)
  const records = JSON.parse(raw.toString()) as {
    service: string
    service_name: string
    route_short_name: string
    route_long_name: string
    geometry: { type: string; coordinates: RouteCoordinate[][] }
  }[]
  const names: Record<string, string> = {}
  const paths = mergeRoutePaths(
    records.flatMap((row) => {
      const service = bus ? row.route_short_name : row.service
      if (!service || row.geometry.type !== "MultiLineString")
        throw new Error(`Invalid MTA route: ${dataset}`)
      names[service] = bus ? row.route_long_name : row.service_name
      return row.geometry.coordinates.map((points) => ({ service, points }))
    }),
  )
  const count = Object.keys(names).length
  if (count !== (bus ? 392 : 27) || !paths.length)
    throw new Error(`Incomplete MTA routes: ${dataset}`)
  writeFileSync(`${dir}/${id}.bin`, gzipSync(JSON.stringify({ names, paths })))
  console.log(id, count, paths.length)
  return { snapshot, url, note, dataset, records: records.length, tiles: [id] }
}
