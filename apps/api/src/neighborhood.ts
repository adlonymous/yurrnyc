import type { D1Database } from "@cloudflare/workers-types"
import { Schema } from "effect"
import { distanceMeters } from "@yurrnyc/geospatial"
import { AddressOrigin, resolveAddress } from "./resolve-address"
import { inspectionSearchCells, validInspectionDate } from "./inspection-grid"
import { investigationPage } from "./investigation-page"

import {
  neighborhoodLayers,
  type NeighborhoodRecord,
  type NeighborhoodManifest,
} from "./neighborhood-layers"
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    layer: Schema.Literals(neighborhoodLayers),
    origin: AddressOrigin,
    radiusMeters: Schema.Number,
    period: Schema.Struct({ fromInclusive: Schema.String, toExclusive: Schema.String }),
    snapshotId: Schema.optional(Schema.String),
    cursor: Schema.optional(Schema.String),
  }),
)

/** Filter geographic membership before pagination. Undated inventories ignore the date picker. */
export async function handleNeighborhood(request: Request, db: D1Database) {
  const invalid = () => Response.json({ error: "Invalid neighborhood query" }, { status: 400 })
  let input
  try {
    input = decode(await request.json())
  } catch {
    return invalid()
  }
  const { layer, origin, radiusMeters, period, snapshotId, cursor } = input
  if (
    !Number.isInteger(radiusMeters) ||
    radiusMeters < 100 ||
    radiusMeters > 500 ||
    !validInspectionDate(period.fromInclusive) ||
    !validInspectionDate(period.toExclusive) ||
    period.fromInclusive >= period.toExclusive ||
    (cursor !== undefined && (!snapshotId || !origin.addressPointId || !origin.addressVersion)) ||
    (snapshotId !== undefined && !/^[a-f0-9]{64}$/.test(snapshotId))
  )
    return invalid()
  const release = await (
    snapshotId
      ? db
          .prepare(
            "SELECT snapshot,manifest FROM neighborhood_releases WHERE layer=? AND snapshot=?",
          )
          .bind(layer, snapshotId)
      : db
          .prepare(
            "SELECT snapshot,manifest FROM neighborhood_releases WHERE layer=? ORDER BY revision DESC LIMIT 1",
          )
          .bind(layer)
  ).first<{ snapshot: string; manifest: string }>()
  if (!release) return Response.json({ error: "Neighborhood release unavailable" }, { status: 404 })
  const manifest = JSON.parse(release.manifest) as NeighborhoodManifest
  const coverage =
    !manifest.fromInclusive || !manifest.toExclusive
      ? "inventory"
      : manifest.fromInclusive >= period.toExclusive || manifest.toExclusive <= period.fromInclusive
        ? "unavailable"
        : manifest.fromInclusive > period.fromInclusive || manifest.toExclusive < period.toExclusive
          ? "partial"
          : "full"
  const resolved = await resolveAddress(db, origin)
  if (resolved instanceof Response) return resolved
  const query = {
    layer,
    origin: resolved.origin,
    radiusMeters,
    period,
    snapshotId: release.snapshot,
  }
  const page = await investigationPage(query, cursor)
  if (!page) return invalid()
  const center = resolved.resolution.location
  const { keys, dx, dy } = inspectionSearchCells(center.latitude, center.longitude, radiusMeters)
  const cells = await db
    .prepare(
      `SELECT payload FROM neighborhood_cells WHERE snapshot=? AND cell IN (${keys.map(() => "?")}) ORDER BY cell,part`,
    )
    .bind(release.snapshot, ...keys)
    .all<{ payload: string }>()
  const matches = []
  for (const row of cells.results) {
    for (const item of JSON.parse(row.payload) as NeighborhoodRecord[]) {
      if (item.date && (item.date < period.fromInclusive || item.date >= period.toExclusive))
        continue
      if (
        Math.abs(center.latitude - item.latitude) > dy ||
        Math.abs(center.longitude - item.longitude) > dx
      )
        continue
      const meters = distanceMeters({ origin: center, destination: item })
      if (meters <= radiusMeters) matches.push({ ...item, distanceMeters: meters })
    }
  }
  matches.sort((a, b) => a.distanceMeters - b.distanceMeters)
  const { queryId, offset, semanticVersion } = page
  if (offset && offset >= matches.length) return invalid()
  return Response.json({
    coverage,
    warnings: [
      ...manifest.limitations,
      ...(coverage === "inventory"
        ? ["Date filter does not apply to this inventory."]
        : coverage === "unavailable"
          ? ["Outside source coverage. Zero returned rows cannot establish absence."]
          : coverage === "partial"
            ? ["Partial date coverage."]
            : []),
    ],
    queryId,
    query,
    semanticVersion,
    manifest,
    total: matches.length,
    evidence: matches
      .slice(offset, offset + 250)
      .map((item) => (layer === "incidents" ? { ...item, distanceMeters: undefined } : item)),
    nextCursor: matches.length > offset + 250 ? `${queryId}:${offset + 250}` : null,
  })
}
