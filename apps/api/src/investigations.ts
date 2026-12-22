import type { D1Database } from "@cloudflare/workers-types"
import { Effect, Schema } from "effect"
import { GeographicPoint, distanceMeters } from "@yurrnyc/geospatial"
import { AddressOrigin, resolveAddress } from "./resolve-address"
import {
  inInspectionBounds,
  inspectionSearchCells,
  validInspectionDate,
  type InspectionGroup,
} from "./inspection-grid"

const InvestigationRequest = Schema.Struct({
  city: Schema.Literal("us-ny-nyc"),
  capability: Schema.Literal("rodent_inspections"),
  area: Schema.Struct({
    origin: Schema.Union([GeographicPoint, AddressOrigin]),
    radiusMeters: Schema.Number,
  }),
  period: Schema.Struct({ fromInclusive: Schema.String, toExclusive: Schema.String }),
  snapshotId: Schema.optional(Schema.String),
  cursor: Schema.optional(Schema.String),
})
const invalid = () => Response.json({ error: "Invalid investigation request" }, { status: 400 })
const unavailable = () =>
  Response.json({ error: "Inspection snapshot unavailable" }, { status: 503 })
type Manifest = { snapshotId: string; fromInclusive: string; toExclusive: string }

async function investigate(db: D1Database, input: typeof InvestigationRequest.Type) {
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
  const release = await (
    snapshotId
      ? db.prepare("SELECT manifest FROM inspection_releases WHERE snapshot=?").bind(snapshotId)
      : db.prepare("SELECT manifest FROM inspection_releases ORDER BY revision DESC LIMIT 1")
  ).first<string>("manifest")
  if (!release)
    return snapshotId
      ? Response.json({ error: "Unknown inspection snapshot" }, { status: 404 })
      : unavailable()
  const snapshot = JSON.parse(release) as Manifest
  if (period.fromInclusive < snapshot.fromInclusive || period.toExclusive > snapshot.toExclusive)
    return Response.json({ error: "Outside inspection coverage", snapshot }, { status: 422 })
  const query = {
    city: input.city,
    capability: input.capability,
    area: { origin: resolved?.origin ?? { latitude, longitude }, radiusMeters },
    period: { fromInclusive: period.fromInclusive, toExclusive: period.toExclusive },
    snapshotId: snapshot.snapshotId,
  }
  const semanticVersion = 1
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ query, semanticVersion })),
  )
  const queryId = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("")
  const offset = cursor === undefined ? 0 : Number(cursor.split(":")[1])
  if (
    cursor !== undefined &&
    (!Number.isSafeInteger(offset) ||
      offset <= 0 ||
      offset % 250 ||
      cursor !== `${queryId}:${offset}`)
  )
    return invalid()
  const { dy, dx, keys } = inspectionSearchCells(latitude, longitude, radiusMeters)
  const cells = await db
    .prepare(
      `SELECT payload FROM inspection_cells WHERE snapshot=? AND cell IN (${keys.map(() => "?").join(",")}) ORDER BY cell`,
    )
    .bind(snapshot.snapshotId, ...keys)
    .all<{ payload: string }>()
  let total = 0
  const evidence = []
  for (const row of cells.results) {
    for (const [lat, lon, events] of JSON.parse(row.payload) as InspectionGroup[]) {
      if (Math.abs(lat - latitude) > dy || Math.abs(lon - longitude) > dx) continue
      const destination = { latitude: lat, longitude: lon }
      const meters = distanceMeters({ origin, destination })
      if (meters > radiusMeters) continue
      for (const [sourceId, inspectedAt] of events) {
        if (inspectedAt < period.fromInclusive || inspectedAt >= period.toExclusive) continue
        if (total >= offset && evidence.length < 250)
          evidence.push({ sourceId, inspectedAt, location: destination, distanceMeters: meters })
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
    evidence,
    nextCursor: offset + evidence.length < total ? `${queryId}:${offset + evidence.length}` : null,
    warnings: [
      ...(resolved ? ["Nearby inspections are not attributed to this building or parcel."] : []),
      ...(resolved && resolved.resolution.footprints.length === 0
        ? ["Footprint and parcel link unresolved."]
        : []),
      "Only NYC study-area records with usable coordinates are included.",
      "Inspection counts do not indicate positive findings.",
    ],
  })
}

/** Public investigation endpoint; storage failures must never appear as zero matches. */
export function handleInvestigation(request: Request, db: D1Database) {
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
    const input = yield* Schema.decodeUnknownEffect(InvestigationRequest, {
      onExcessProperty: "error",
    })(raw)
    return yield* Effect.tryPromise(() => investigate(db, input)).pipe(
      Effect.catch(() => Effect.succeed(unavailable())),
    )
  }).pipe(Effect.catch(() => Effect.succeed(invalid())))
}
