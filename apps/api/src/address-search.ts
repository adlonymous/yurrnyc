import type { D1Database } from "@cloudflare/workers-types"
import {
  addressLookupKey,
  nycBoroughs,
  normalizeListingAddress,
  type NycAddressPoint,
} from "./nyc-address"

/** Use the address index itself for suggestions. A choice must still pass exact resolution. */
export async function searchAddresses(request: Request, db: D1Database) {
  const params = new URL(request.url).searchParams
  const version = params.get("version"),
    bin = params.get("bin"),
    q = params.get("q")
  const invalid = () =>
    Response.json(
      { error: "Enter a house number and street or a valid building ID." },
      { status: 400 },
    )
  if (
    (version !== null && !/^[a-f0-9]{64}$/.test(version)) ||
    (bin !== null && (!/^[1-5]\d{6}$/.test(bin) || bin.endsWith("000000"))) ||
    (!bin && (!q || q.length > 200))
  )
    return invalid()
  const addressVersion = await (
    version
      ? db.prepare("SELECT version FROM address_releases WHERE version=?").bind(version)
      : db.prepare("SELECT version FROM address_releases ORDER BY revision DESC LIMIT 1")
  ).first<string>("version")
  if (!addressVersion)
    return Response.json({ error: "Address release unavailable" }, { status: version ? 404 : 503 })
  const reply = (candidates: NycAddressPoint[]) =>
    Response.json(
      {
        addressVersion,
        candidates: candidates.map(({ address, bin, zip, addressPointId, alias }) => ({
          address,
          bin,
          zip,
          addressPointId,
          ...(alias && { approximate: true }),
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  if (bin) {
    const rows = await db
      .prepare(
        "SELECT payload FROM address_points WHERE version=? AND json_extract(payload,'$.bin')=? ORDER BY point_id LIMIT 100",
      )
      .bind(addressVersion, bin)
      .all<{ payload: string }>()
    return reply(rows.results.map((row) => JSON.parse(row.payload)))
  }
  const [location, area = ""] = normalizeListingAddress(q!).split(", ")
  const parts = location?.match(/^(\d+(?:-\d+)?)([A-Z]| \d+\/\d+)? (.+)$/)
  if (!parts) return reply([])
  const zip = area.match(/\b\d{5}$/)?.[0]
  const locality = area.replace(/\b\d{5}$/, "").trim()
  const prefixes = nycBoroughs.flatMap((name, i) =>
    name.startsWith(locality) ? [addressLookupKey(String(i + 1), parts[1]!, parts[3]!)] : [],
  )
  if (!prefixes.length) return reply([])
  // Bound each range independently so a common street in one borough cannot hide the others.
  const query = prefixes
    .map(
      () =>
        `SELECT * FROM (SELECT payload FROM address_points WHERE version=? AND lookup>=? AND lookup<? AND json_extract(payload,'$.bin')!='' ${parts[2] ? "AND json_extract(payload,'$.suffix')=?" : ""} ${zip ? "AND json_extract(payload,'$.zip')=?" : ""} ORDER BY lookup,point_id LIMIT 8)`,
    )
    .join(" UNION ALL ")
  const values = prefixes.flatMap((prefix) => [
    addressVersion,
    prefix,
    prefix + "\uffff",
    ...(parts[2] ? [parts[2].trim()] : []),
    ...(zip ? [zip] : []),
  ])
  const rows = await db
    .prepare(query)
    .bind(...values)
    .all<{ payload: string }>()
  const candidates = rows.results.map((r) => JSON.parse(r.payload) as NycAddressPoint)
  candidates.sort(
    (a, b) => a.address.length - b.address.length || a.address.localeCompare(b.address),
  )
  return reply(candidates.slice(0, 8))
}
