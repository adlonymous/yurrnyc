import type { D1Database } from "@cloudflare/workers-types"
import {
  addressLookupKey,
  nycBoroughs,
  normalizeListingAddress,
  streetSearchPrefix,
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
  const normalized = normalizeListingAddress(q!)
  const zip = normalized.match(/ (\d{5})$/)?.[1]
  const [location = "", locality = ""] = normalized.replace(/,? \d{5}$/, "").split(", ")
  if (!location || location.length < 2) return reply([])
  const parts = location.match(/^(\d+(?:-\d+)?)([A-Z]| \d+\/\d+)?(?: (.+))?$/)
  const number = parts?.[1]
  const suffix = parts?.[2]?.trim()
  const street = streetSearchPrefix(number ? (parts?.[3] ?? "") : location)
  // Match the expression index in 0008_address_street.sql: borough:number:street → borough:street.
  const key = number
    ? "lookup"
    : "(substr(lookup,1,2) || substr(lookup,3+instr(substr(lookup,3),':')))"
  const ranges = nycBoroughs.flatMap((name, i) => {
    if (!name.startsWith(locality)) return []
    const borough = String(i + 1)
    const base = number ? `${borough}:${number}:` : `${borough}:`
    const text = addressLookupKey(borough, "", street).slice(3)
    return [{ base, text, prefix: base + text }]
  })
  if (!ranges.length) return reply([])
  // Search each borough independently. On a miss, inspect only adjacent indexed keys.
  async function lookup(mode: "prefix" | "number" | "typo") {
    const queries: { sql: string; values: string[] }[] = []
    for (const { base, prefix } of ranges) {
      function range(low: string, high: string, order: "ASC" | "DESC" = "ASC") {
        // Apply ZIP filtering after the bounded neighbor scan for misspellings.
        const filterZip = zip && mode !== "typo"
        const sql = `SELECT * FROM (SELECT lookup,payload FROM address_points
          WHERE version=? AND ${key}>=? AND ${key}<? AND json_extract(payload,'$.bin')!=''
          ${suffix ? "AND json_extract(payload,'$.suffix')=?" : ""}
          ${filterZip ? "AND json_extract(payload,'$.zip')=?" : ""}
          ORDER BY ${key} ${order} LIMIT ${mode === "typo" ? 16 : 10})`
        const values = [addressVersion!, low, high]
        if (suffix) values.push(suffix)
        if (filterZip) values.push(zip)
        queries.push({ sql, values })
      }
      if (mode === "typo") {
        range(base, prefix, "DESC")
        range(prefix, base + "\uffff")
      } else {
        const start = mode === "number" ? base.slice(0, -1) : prefix
        range(start, start + "\uffff")
      }
    }
    // D1 limits compound SELECTs. Batch the two sides of a fuzzy search.
    const statements = []
    for (let i = 0; i < queries.length; i += 5) {
      const group = queries.slice(i, i + 5)
      statements.push(
        db
          .prepare(group.map((q) => q.sql).join(" UNION ALL "))
          .bind(...group.flatMap((q) => q.values)),
      )
    }
    const results = (await db.batch<{ lookup: string; payload: string }>(statements)).flatMap(
      (r) => r.results,
    )
    const matches = results.flatMap(({ lookup, payload }) => {
      const actual = lookup.slice(lookup.indexOf(":", 2) + 1)
      const target = ranges.find((r) => r.base[0] === lookup[0])!.text
      if (mode === "typo" && !nearStreetPrefix(target, actual)) return []
      const point = JSON.parse(payload) as NycAddressPoint
      if (zip && point.zip !== zip) return []
      return [{ point, borough: lookup.charAt(0), exact: actual === target }]
    })
    matches.sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        Number(!!a.point.alias) - Number(!!b.point.alias) ||
        a.point.address.length - b.point.address.length ||
        a.point.address.localeCompare(b.point.address),
    )
    const seen = new Set<string>()
    const boroughs = new Set<string>()
    const first: NycAddressPoint[] = [],
      more: NycAddressPoint[] = []
    for (const { point, borough } of matches) {
      const id = `${point.address}:${point.bin}`
      if (seen.has(id)) continue
      seen.add(id)
      if (boroughs.has(borough)) more.push(point)
      else first.push(point)
      boroughs.add(borough)
    }
    return [...first, ...more].slice(0, 8)
  }
  let rows = await lookup("prefix")
  if (!rows.length && number && !street && !suffix) rows = await lookup("number")
  if (!rows.length && street.length >= 4 && /[A-Z]{4}/.test(street)) rows = await lookup("typo")
  return reply(rows)
}

// Allow one letter edit or adjacent transposition, preserving all street numbers.
function nearStreetPrefix(input: string, street: string) {
  let i = 0
  while (i < input.length && input[i] === street[i]) i++
  const a = input.slice(i),
    b = street.slice(i)
  const letter = (s: string) => /^[A-Z]/.test(s)
  return (
    (letter(a) && b.startsWith(a.slice(1))) ||
    (letter(b) && b.slice(1).startsWith(a)) ||
    (letter(a) && letter(b) && b.slice(1).startsWith(a.slice(1))) ||
    (/^[A-Z]{2}/.test(a) && b.startsWith(a[1]! + a[0]! + a.slice(2)))
  )
}
