import type { D1Database } from "@cloudflare/workers-types"
import { Schema } from "effect"
import { AddressOrigin, resolveAddress } from "./resolve-address"
import { validInspectionDate } from "./inspection-grid"
import { investigationPage } from "./investigation-page"
import { housingTrends, summarizeHousing, violationSeverity, type HpdEvent } from "./hpd-events"
import templates from "./hpd-status-templates-v4.json" with { type: "json" }

/** HPD history requires an address and has building scope, never a radius. */
export const HousingRequest = Schema.Struct({
  city: Schema.Literal("us-ny-nyc"),
  capability: Schema.Literal("housing_conditions"),
  area: Schema.Struct({ origin: AddressOrigin }),
  period: Schema.Struct({ fromInclusive: Schema.String, toExclusive: Schema.String }),
  snapshotId: Schema.optional(Schema.String),
  cursor: Schema.optional(Schema.String),
})

/** A private, build-pinned copy of an HPD release alongside older database snapshots. */
export type HpdArchive = { id: string; fetch: (path: string) => Promise<Response> }
type StoredEvent = HpdEvent & { statusTemplate?: number | null }
type BuildingLink = { building: string; status: string; excludedBinConflicts: number }
async function archiveBuildings(archive: HpdArchive, bin: string) {
  const response = await archive.fetch(`${Number(bin) % 2048}.bin`)
  if (!response.ok || !response.body) throw new Error("HPD building archive unavailable")
  const rows = (await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).json()) as { bin: string; link: BuildingLink; history: StoredEvent[][] }[]
  return rows.filter((row) => row.bin === bin)
}
/** Resolve one registered HPD building before returning even a zero count. */
export async function investigateHousing(
  db: D1Database,
  input: typeof HousingRequest.Type,
  archive?: HpdArchive,
) {
  const {
    period: { fromInclusive, toExclusive },
    snapshotId,
    cursor,
    area: { origin },
  } = input
  const invalid = () => Response.json({ error: "Invalid housing request" }, { status: 400 })
  if (
    !validInspectionDate(fromInclusive) ||
    !validInspectionDate(toExclusive) ||
    fromInclusive >= toExclusive ||
    (snapshotId !== undefined && !/^[a-f0-9]{64}$/.test(snapshotId)) ||
    (cursor !== undefined && (!snapshotId || !origin.addressVersion || !origin.addressPointId))
  )
    return invalid()
  const address = await resolveAddress(db, origin)
  if (address instanceof Response) return address
  const selected = archive && (!snapshotId || snapshotId === archive.id) ? archive : undefined
  const record = selected
    ? await (await selected.fetch("manifest.json")).text()
    : await (
        snapshotId
          ? db.prepare("SELECT manifest FROM hpd_releases WHERE snapshot=?").bind(snapshotId)
          : db.prepare("SELECT manifest FROM hpd_releases ORDER BY revision DESC LIMIT 1")
      ).first<string>("manifest")
  if (!record)
    return Response.json({ error: "HPD snapshot unavailable" }, { status: snapshotId ? 404 : 503 })
  const snapshot = JSON.parse(record) as {
    snapshotId: string
    fromInclusive: string
    toExclusive: string
    transformVersion: number
  }
  if (selected && selected.id !== snapshot.snapshotId)
    throw new Error("HPD archive release mismatch")
  if (fromInclusive < snapshot.fromInclusive || toExclusive > snapshot.toExclusive)
    return Response.json({ error: "Outside HPD coverage", snapshot }, { status: 422 })
  const buildings = selected ? await archiveBuildings(selected, address.resolution.bin) : undefined
  const links = buildings
    ? { results: buildings.map((row) => row.link) }
    : await db
        .prepare(`SELECT building,status,coalesce(excluded,0) AS excludedBinConflicts
      FROM hpd_buildings LEFT JOIN hpd_conflicts USING(snapshot,building) WHERE snapshot=? AND bin=?`)
        .bind(snapshot.snapshotId, address.resolution.bin)
        .all<{ building: string; status: string; excludedBinConflicts: number }>()
  const link = links.results[0]
  if (!link || links.results.length !== 1)
    return Response.json(
      {
        error: "HPD building link unresolved",
        resolution: address.resolution,
        snapshot,
        links: links.results,
      },
      { status: 422 },
    )
  const query = {
    city: input.city,
    capability: input.capability,
    area: { origin: address.origin },
    period: { fromInclusive, toExclusive },
    snapshotId: snapshot.snapshotId,
  }
  const page = await investigationPage(query, cursor)
  if (!page) return invalid()
  const { queryId, semanticVersion, offset } = page
  const history = buildings
    ? undefined
    : await db
        .prepare("SELECT payload FROM hpd_history WHERE snapshot=? AND building=? ORDER BY part")
        .bind(snapshot.snapshotId, link.building)
        .all<{ payload: string }>()
  const stored = buildings
    ? buildings[0]!.history.flat()
    : history!.results.flatMap((r) => JSON.parse(r.payload) as StoredEvent[])
  const events = stored
    .filter((e) => e.date >= fromInclusive && e.date < toExclusive)
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.kind.localeCompare(b.kind) ||
        a.sourceId.localeCompare(b.sourceId),
    )
  if (offset && offset >= events.length) return invalid()
  const evidence = events.slice(offset, offset + 250).map(({ statusTemplate, ...event }) => {
    if (snapshot.transformVersion === 4 && event.kind === "problem")
      return {
        ...event,
        outcome: statusTemplate == null ? null : (templates[statusTemplate] ?? null),
      }
    return snapshot.transformVersion >= 3 && event.kind === "violation"
      ? { ...event, severity: violationSeverity(event.violationClass) }
      : event
  })
  return Response.json({
    queryId,
    semanticVersion,
    query,
    snapshot,
    resolution: {
      ...address.resolution,
      hpdBuildingId: link.building,
      registerStatus: link.status,
      excludedBinConflictsInSnapshot: link.excludedBinConflicts,
    },
    total: events.length,
    summary: summarizeHousing(events),
    ...(snapshot.transformVersion >= 3 && { trends: housingTrends(events, query.period) }),
    evidence,
    nextCursor: offset + 250 < events.length ? `${queryId}:${offset + 250}` : null,
    warnings: [
      "Complaints are reports. Topic counts exclude flagged duplicates and can overlap.",
      "Open refers to violation status at extraction for inspections in the requested period. Older violations may remain open.",
      "Records without an exact HPD building link or with a conflicting BIN are excluded.",
      ...(snapshot.transformVersion >= 3
        ? [
            "Recurring means reported in at least two complete December–February winters. Reports may describe separate incidents.",
            "Correction deadlines, certification dates and closed status do not establish that repairs were completed.",
          ]
        : []),
      ...(link.excludedBinConflicts
        ? [
            `${link.excludedBinConflicts} records for this HPD building ID had a conflicting BIN across the full snapshot.`,
          ]
        : []),
      ...(link.status !== "Active" ? ["HPD building registration is not active."] : []),
    ],
  })
}
