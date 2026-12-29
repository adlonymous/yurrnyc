import type { D1Database } from "@cloudflare/workers-types"
import { Schema } from "effect"
import { parseNycAddress, type NycAddressPoint } from "./nyc-address"

/** Pin both the address release and selected entrance on replay. */
export const AddressOrigin = Schema.Struct({
  address: Schema.String,
  addressVersion: Schema.optional(Schema.String),
  addressPointId: Schema.optional(Schema.String),
})

/** Refuse unrelated fallbacks and expose conflicts for explicit selection. */
export async function resolveAddress(db: D1Database, input: typeof AddressOrigin.Type) {
  const parsed = parseNycAddress(input.address)
  if (
    !parsed ||
    (input.addressVersion !== undefined && !/^[a-f0-9]{64}$/.test(input.addressVersion)) ||
    (input.addressPointId !== undefined &&
      (!input.addressVersion || !/^\d+$/.test(input.addressPointId)))
  )
    return Response.json(
      { error: "Expected street address, borough and optional ZIP" },
      { status: 400 },
    )
  const release = await (
    input.addressVersion
      ? db
          .prepare("SELECT version,manifest FROM address_releases WHERE version=?")
          .bind(input.addressVersion)
      : db.prepare("SELECT version,manifest FROM address_releases ORDER BY revision DESC LIMIT 1")
  ).first<{ version: string; manifest: string }>()
  if (!release)
    return Response.json(
      { error: "Address release unavailable" },
      { status: input.addressVersion ? 404 : 503 },
    )
  const rows = await db
    .prepare("SELECT payload FROM address_points WHERE version=? AND lookup=? ORDER BY point_id")
    .bind(release.version, parsed.key)
    .all<{ payload: string }>()
  const candidates = rows.results
    .map((r) => JSON.parse(r.payload) as NycAddressPoint)
    .filter(
      (p) =>
        (!parsed.zip || p.zip === parsed.zip) &&
        (!parsed.suffix || p.suffix === parsed.suffix) &&
        (!input.addressPointId || p.addressPointId === input.addressPointId),
    )
  const exact = candidates.filter((p) => p.suffix === parsed.suffix)
  // An unsuffixed point can stand alone only if every variant agrees on the building.
  const preferExact = exact.length === 1 && candidates.every((p) => p.bin === exact[0]!.bin)
  const point = preferExact ? exact[0] : candidates[0]
  if (
    !point ||
    (!parsed.suffix && !input.addressPointId && point.suffix && candidates.length === 1)
  )
    return Response.json({ error: "No exact NYC address match" }, { status: 404 })
  const addressVersion = release.version
  if (candidates.length > 1 && !preferExact)
    return Response.json(
      { error: "Select an address point", addressVersion, candidates },
      { status: 409 },
    )
  if (!point.bin)
    return Response.json(
      { error: "Building identity unresolved", addressVersion, point },
      { status: 422 },
    )
  return {
    origin: { address: point.address, addressVersion, addressPointId: point.addressPointId },
    resolution: {
      ...point,
      addressVersion,
      source: JSON.parse(release.manifest),
      method: point.alias?.method ?? "address_point",
      ...(point.alias && {
        locationAccuracy: "Approximate building location; not a verified entrance.",
      }),
    },
  }
}
