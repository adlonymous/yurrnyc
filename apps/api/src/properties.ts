import type { D1Database } from "@cloudflare/workers-types"
import { Schema } from "effect"
import { AddressOrigin, resolveAddress } from "./resolve-address"

/** PLUTO fields describe the entire MapPLUTO lot. */
export type PropertyLot = {
  yearBuilt: number | null
  residentialUnits: number | null
  totalUnits: number | null
  buildings: number | null
  buildingClass: string | null
  ownerType: string | null
  ownerOrganization: string | null
}

/** HPD agent and corporate owner are separate filed roles. */
export type PropertyRegistration = {
  registrationId: string
  buildingId: string
  bbl: string | null
  registered: string | null
  ends: string | null
  sharedId: boolean
  agents: string[]
  corporateOwners: string[]
}

/** Source freshness is the agency update time, independent of retrieval. */
export type PropertyFile = {
  file: string
  dataset: string
  updatedAt: string
  retrievedAt: string
  sha256: string
  rows: number
  sourceRows: number
}

const validRequest = Schema.is(
  Schema.Struct({ origin: AddressOrigin, snapshotId: Schema.optional(Schema.String) }),
)

async function lookupProperty(
  db: D1Database,
  origin: typeof AddressOrigin.Type,
  snapshotId?: string,
) {
  const address = await resolveAddress(db, origin)
  if (address instanceof Response) return address
  const record = await (
    snapshotId
      ? db.prepare("SELECT manifest FROM property_releases WHERE snapshot=?").bind(snapshotId)
      : db.prepare("SELECT manifest FROM property_releases ORDER BY revision DESC LIMIT 1")
  ).first<string>("manifest")
  if (!record)
    return Response.json(
      { error: "Property snapshot unavailable" },
      { status: snapshotId ? 404 : 503 },
    )
  const snapshot = JSON.parse(record) as {
    snapshotId: string
    files: PropertyFile[]
    plutoVersion: string
  }
  const { bin, footprints } = address.resolution
  const mapLots = new Set(footprints.map((f) => f.mapPlutoBbl).filter(Boolean))
  const physicalLots = new Set(footprints.map((f) => f.baseBbl).filter(Boolean))
  const bbl = mapLots.size === 1 ? [...mapLots][0]! : null
  const [lotRow, registrationRow] = await Promise.all([
    bbl
      ? db
          .prepare("SELECT payload FROM property_lots WHERE snapshot=? AND bbl=?")
          .bind(snapshot.snapshotId, bbl)
          .first<string>("payload")
      : null,
    db
      .prepare("SELECT payload FROM property_registrations WHERE snapshot=? AND bin=?")
      .bind(snapshot.snapshotId, bin)
      .first<string>("payload"),
  ])
  const lot: PropertyLot | null = lotRow ? JSON.parse(lotRow) : null
  const ageAsOfYear = Number(snapshot.files[0]!.updatedAt.slice(0, 4))
  const registrations: PropertyRegistration[] = registrationRow ? JSON.parse(registrationRow) : []
  const candidate = registrations[0]
  const registrationIssue = !candidate
    ? "No HPD registration matched this building number."
    : registrations.length !== 1 || candidate.sharedId
      ? "HPD lists multiple registration links. Organizations are withheld."
      : !candidate.bbl || (!physicalLots.size && !mapLots.size)
        ? "The registration’s tax lot could not be verified."
        : !(physicalLots.size === 1 && physicalLots.has(candidate.bbl)) && candidate.bbl !== bbl
          ? "The HPD lot does not match a unique footprint lot."
          : null
  const lotIssue =
    mapLots.size > 1
      ? "Footprints point to multiple MapPLUTO lots."
      : !bbl
        ? "No MapPLUTO lot is linked to this building."
        : !lot
          ? "The linked lot is missing from this PLUTO release."
          : null
  return {
    query: { origin: address.origin, snapshotId: snapshot.snapshotId },
    resolution: address.resolution,
    snapshot,
    bbl,
    lot: lot && {
      ...lot,
      ageAsOfYear,
      approximateAgeYears: lot.yearBuilt ? ageAsOfYear - lot.yearBuilt : null,
    },
    lotIssue,
    registration: registrationIssue ? null : candidate!,
    registrationIssue,
  }
}

/** Successful response including both replay pins and partial match reasons. */
export type PropertyResult = Exclude<Awaited<ReturnType<typeof lookupProperty>>, Response>

/** Resolve a property by exact address point, BIN and footprint parcel links. */
export async function handleProperties(request: Request, db: D1Database): Promise<Response> {
  if (request.method !== "POST")
    return Response.json({ error: "POST required" }, { status: 405, headers: { Allow: "POST" } })
  const body: unknown = await request.json().catch(() => null)
  if (
    !validRequest(body) ||
    (body.snapshotId !== undefined && !/^[a-f0-9]{64}$/.test(body.snapshotId))
  )
    return Response.json({ error: "Invalid property request" }, { status: 400 })
  const result = await lookupProperty(db, body.origin, body.snapshotId)
  return result instanceof Response ? result : Response.json(result)
}
