import type { D1Database } from "@cloudflare/workers-types"
import { Effect, Schema } from "effect"
import { GeographicPoint, distanceMeters } from "@yurrnyc/geospatial"
import { AddressOrigin, resolveAddress } from "./resolve-address"
import { HousingRequest, investigateHousing, type HpdArchive } from "./housing-history"
import { investigationPage } from "./investigation-page"
import type { ServiceRequestGroup } from "./service-requests"
import {
  inInspectionBounds,
  inspectionResultCounts,
  inspectionSearchCells,
  validInspectionDate,
  type InspectionGroup,
} from "./inspection-grid"

const spatialFields = {
  city: Schema.Literal("us-ny-nyc"),
  area: Schema.Struct({
    origin: Schema.Union([GeographicPoint, AddressOrigin]),
    radiusMeters: Schema.Number,
  }),
  period: Schema.Struct({ fromInclusive: Schema.String, toExclusive: Schema.String }),
  snapshotId: Schema.optional(Schema.String),
  cursor: Schema.optional(Schema.String),
}
const InvestigationRequest = Schema.Struct({
  ...spatialFields,
  capability: Schema.Literal("rodent_inspections"),
})
const ServiceRequestQuery = Schema.Struct({
  ...spatialFields,
  capability: Schema.Literal("service_requests"),
  topic: Schema.optional(
    Schema.Literals(["noise", "illegal_parking", "street_conditions", "sanitation"]),
  ),
})
const invalid = () => Response.json({ error: "Invalid investigation request" }, { status: 400 })
const unavailable = () =>
  Response.json({ error: "Investigation snapshot unavailable" }, { status: 503 })
type Manifest = {
  snapshotId: string
  fromInclusive: string
  toExclusive: string
  transformVersion: number
}

async function investigate(
  db: D1Database,
  input: typeof InvestigationRequest.Type | typeof ServiceRequestQuery.Type,
) {
  const {
    area: { origin: requested, radiusMeters },
    period,
    snapshotId,
    cursor,
  } = input
  if (
    cursor !== undefined &&
    "address" in requested &&
    (!requested.addressVersion || !requested.addressPointId)
  )
    return invalid()
  const resolved = "address" in requested ? await resolveAddress(db, requested) : undefined
  if (resolved instanceof Response) return resolved
  const origin = "latitude" in requested ? requested : resolved!.resolution.location
  const { latitude, longitude } = origin
  if (
    !inInspectionBounds(latitude, longitude) ||
    !Number.isInteger(radiusMeters) ||
    radiusMeters < 100 ||
    radiusMeters > 500 ||
    !validInspectionDate(period.fromInclusive) ||
    !validInspectionDate(period.toExclusive) ||
    period.fromInclusive >= period.toExclusive ||
    (snapshotId !== undefined && !/^[0-9a-f]{64}$/.test(snapshotId)) ||
    (cursor !== undefined && !snapshotId)
  )
    return invalid()
  const service = input.capability === "service_requests"
  const topic = service ? input.topic : undefined
  const table = service ? "service_request_releases" : "inspection_releases"
  const release = await (
    snapshotId
      ? db.prepare(`SELECT manifest FROM ${table} WHERE snapshot=?`).bind(snapshotId)
      : db.prepare(`SELECT manifest FROM ${table} ORDER BY revision DESC LIMIT 1`)
  ).first<string>("manifest")
  if (!release)
    return snapshotId
      ? Response.json({ error: "Unknown investigation snapshot" }, { status: 404 })
      : unavailable()
  const snapshot = JSON.parse(release) as Manifest
  if (period.fromInclusive < snapshot.fromInclusive || period.toExclusive > snapshot.toExclusive)
    return Response.json({ error: "Outside dataset coverage", snapshot }, { status: 422 })
  const query = {
    city: input.city,
    capability: input.capability,
    area: { origin: resolved?.origin ?? { latitude, longitude }, radiusMeters },
    period: { fromInclusive: period.fromInclusive, toExclusive: period.toExclusive },
    snapshotId: snapshot.snapshotId,
    ...(topic ? { topic } : {}),
  }
  const page = await investigationPage(query, cursor)
  if (!page) return invalid()
  const { queryId, semanticVersion, offset } = page
  const { dy, dx, keys } = inspectionSearchCells(latitude, longitude, radiusMeters)
  const cells = await db
    .prepare(
      `SELECT payload FROM ${service ? "service_request_cells" : "inspection_cells"} WHERE snapshot=? AND cell IN (${keys.map(() => "?").join(",")}) ORDER BY cell${service ? ",part" : ""}`,
    )
    .bind(snapshot.snapshotId, ...keys)
    .all<{ payload: string }>()
  let total = 0
  const summary = { noise: 0, illegal_parking: 0, street_conditions: 0, sanitation: 0 }
  const byResult =
    !service && snapshot.transformVersion === 2 ? inspectionResultCounts() : undefined
  const evidence = []
  for (const row of cells.results) {
    for (const [lat, lon, events] of JSON.parse(row.payload) as (
      | InspectionGroup
      | ServiceRequestGroup
    )[]) {
      if (Math.abs(lat - latitude) > dy || Math.abs(lon - longitude) > dx) continue
      const destination = { latitude: lat, longitude: lon }
      const meters = distanceMeters({ origin, destination })
      if (meters > radiusMeters) continue
      for (const event of events) {
        const date = Array.isArray(event) ? event[1] : event.createdAt
        if (date < period.fromInclusive || date >= period.toExclusive) continue
        if (!Array.isArray(event)) {
          if (topic && event.topic !== topic) continue
          summary[event.topic]++
        } else if (byResult) {
          const result = event[2]
          if (!result || !Object.hasOwn(byResult, result)) return unavailable()
          byResult[result]++
        }
        if (total >= offset && evidence.length < 250) {
          const details = Array.isArray(event)
            ? { sourceId: event[0], inspectedAt: event[1], result: event[2] }
            : event
          evidence.push({ ...details, location: destination, distanceMeters: meters })
        }
        total++
      }
    }
  }
  if (offset && offset >= total) return invalid()
  return Response.json({
    queryId,
    query,
    semanticVersion,
    snapshot,
    resolution: resolved?.resolution,
    total,
    summary: service ? summary : byResult ? { byResult } : undefined,
    evidence,
    nextCursor: offset + evidence.length < total ? `${queryId}:${offset + evidence.length}` : null,
    warnings: [
      ...(resolved ? ["Nearby records are not attributed to this building or parcel."] : []),
      ...(resolved && resolved.resolution.footprints.length === 0
        ? ["Footprint and parcel link unresolved."]
        : []),
      "Only NYC study-area records with usable coordinates are included.",
      ...(service
        ? [
            "Selected 311 reports may describe the same incident. They do not confirm a condition or parking availability.",
            "HPD agencies and matching HPD request keys in the release window are excluded.",
          ]
        : byResult
          ? [
              "DOHMH results describe individual visits, including treatments and monitoring. Nearby records do not establish a current infestation at the selected location.",
            ]
          : ["Inspection counts do not indicate positive findings."]),
    ],
  })
}

/** Public investigation endpoint; storage failures must never appear as zero matches. */
export function handleInvestigation(request: Request, db: D1Database, archive?: HpdArchive) {
  return Effect.gen(function* () {
    const raw = yield* Effect.tryPromise(async () => {
      if (!request.body) throw new Error("Investigation body missing")
      const reader = request.body.getReader()
      const buffer = new Uint8Array(8192)
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (size + value.length > buffer.length) {
          await reader.cancel()
          throw new Error("Investigation body exceeds 8192 bytes")
        }
        buffer.set(value, size)
        size += value.length
      }
      return JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)),
      ) as unknown
    })
    const input = yield* Schema.decodeUnknownEffect(
      Schema.Union([InvestigationRequest, HousingRequest, ServiceRequestQuery]),
      {
        onExcessProperty: "error",
      },
    )(raw)
    return yield* Effect.tryPromise(() =>
      input.capability === "housing_conditions"
        ? investigateHousing(db, input, archive)
        : investigate(db, input),
    ).pipe(Effect.catch(() => Effect.succeed(unavailable())))
  }).pipe(Effect.catch(() => Effect.succeed(invalid())))
}
