import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, open, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "csv-parse"
import { streetQueries } from "./street-activity-sources.ts"

type Feed = keyof typeof streetQueries
type Row = Record<string, string>
type Point = { latitude: number; longitude: number }
type Entry = Point & { sourceId: string; title: string; detail: string; date?: string }
const agencies = {
  dob: "Department of Buildings",
  legacy: "Department of Buildings",
  parking: "Department of Transportation",
  roadwork: "Department of Transportation",
  current: "Police Department",
  historic: "Police Department",
}
const rad = Math.PI / 180
const e = Math.sqrt(0.0066943800229)
const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - (e * Math.sin(phi)) ** 2)
function t(phi: number) {
  const s = e * Math.sin(phi)
  return Math.tan(Math.PI / 4 - phi / 2) / ((1 - s) / (1 + s)) ** (e / 2)
}
const a = (41 + 2 / 60) * rad,
  b = (40 + 40 / 60) * rad
const n = Math.log(m(a) / m(b)) / Math.log(t(a) / t(b))
const factor = (6378137 * m(a)) / (n * t(a) ** n)
const origin = factor * t((40 + 10 / 60) * rad) ** n

/** EPSG:2263 US survey feet, inverse Lambert conformal conic on GRS80. */
export function dotCoordinates(x: number, y: number): Point {
  const dx = (x * 1200) / 3937 - 300000,
    dy = origin - (y * 1200) / 3937
  const tau = (Math.hypot(dx, dy) / factor) ** (1 / n)
  let phi = Math.PI / 2 - 2 * Math.atan(tau)
  for (let i = 0; i < 5; i++) {
    const s = e * Math.sin(phi)
    phi = Math.PI / 2 - 2 * Math.atan(tau * ((1 - s) / (1 + s)) ** (e / 2))
  }
  return {
    latitude: +(phi / rad).toFixed(6),
    longitude: +(-74 + Math.atan2(dx, dy) / n / rad).toFixed(6),
  }
}
function valid(p: Point) {
  return (
    p.latitude >= 40.47 && p.latitude <= 40.93 && p.longitude >= -74.27 && p.longitude <= -73.68
  )
}
function clean(s: string | undefined) {
  return s?.trim().replace(/\s+/g, " ") ?? ""
}
function geometry(wkt: string) {
  if (!/^(POINT|LINESTRING|MULTIPOINT|MULTILINESTRING) /.test(wkt)) return
  const pairs = [...wkt.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)]
  if (!pairs.length) return
  let x = 0,
    y = 0
  for (const pair of pairs) {
    x += Number(pair[1])
    y += Number(pair[2])
    if (
      Math.hypot(Number(pair[1]) - Number(pairs[0]![1]), Number(pair[2]) - Number(pairs[0]![2])) >
      3000
    )
      return
  }
  const point = dotCoordinates(x / pairs.length, y / pairs.length)
  return valid(point) ? point : undefined
}
function blockKey(r: Row) {
  const on = clean(r.onstreetname),
    from = clean(r.fromstreetname),
    to = clean(r.tostreetname)
  if (!on || !from || !r.boroughname) return
  const streets = to ? [on, ...[from, to].sort()] : [on, from].sort()
  return [r.boroughname, ...streets].join("|")
}
const blocks = new Map<string, Point | null>()
function roadwork(r: Row) {
  const key = blockKey(r)
  const direct = geometry(r.wkt ?? "")
  const point = direct ?? (key && blocks.get(key))
  if (!point) return
  const location = [clean(r.onstreetname), clean(r.fromstreetname), clean(r.tostreetname)]
    .filter(Boolean)
    .join(" / ")
  const period = [r.issuedworkstartdate, r.issuedworkenddate]
    .map((d) => d?.slice(0, 10))
    .filter(Boolean)
    .join(" to ")
  return {
    ...point,
    sourceId: r.permitnumber!,
    date: r.permitissuedate!.slice(0, 10),
    title: clean(r.permittypedesc) || "Street work permit",
    detail: [
      location,
      period && `Authorized ${period}`,
      direct ? "DOT geometry" : "Approximate DOT street match",
    ]
      .filter(Boolean)
      .join(" · "),
  }
}
function parking(r: Row) {
  const description = clean(r.sign_description)
  if (
    !description ||
    /^(Description unavailable|Description not)/i.test(description) ||
    /ROUTE PANEL|DESTINATION PANEL|LOCATION PANEL/i.test(description)
  )
    return
  const cleaning = /BROOM|BRROM|STREET CLEANING|STREET SWEEP/i.test(description)
  if (
    !cleaning &&
    !/PARK|STAND|STOP|METER|HMP|LOADING|PAY-BY-CELL|AVO\b|AUTHORIZED VEHICLE/i.test(description)
  )
    return
  return {
    ...dotCoordinates(Number(r.sign_x_coord), Number(r.sign_y_coord)),
    sourceId: r.row_id!,
    title: cleaning ? "Street cleaning" : "Parking regulation",
    detail: [
      description,
      clean(r.on_street),
      r.side_of_street && `${r.side_of_street} side`,
      r.sign_code,
    ]
      .filter(Boolean)
      .join(" · "),
  }
}
function incident(r: Row) {
  if (!r.cmplnt_num) throw new Error("Missing NYPD complaint key")
  return {
    sourceId: createHash("sha256").update(r.cmplnt_num).digest("hex").slice(0, 32),
    latitude: Number(r.lat),
    longitude: Number(r.lon),
    date: r.rpt_dt!.slice(0, 10),
    title: clean(r.ofns_desc).replace(/^\(null\)$/i, "") || "Unspecified offense",
    detail: `Reported ${clean(r.law_cat_cd).toLowerCase()} · Approximate location`,
  }
}
const input = process.argv[2],
  output = process.argv[3]
const times = new Map<Feed, string>()
async function* rows(key: Feed) {
  const meta = JSON.parse(await readFile(join(input!, key + ".json"), "utf8"))
  times.set(key, meta.retrievedAt)
  let count = 0
  for await (const row of createReadStream(join(input!, key + ".csv")).pipe(
    parse({ columns: true }),
  )) {
    count++
    yield row as Row
  }
  if (!count || count >= 1000000 || (key !== "blocks" && count !== meta.count))
    throw new Error(`Street source count mismatch ${key}: ${count} vs ${meta.count}`)
}
async function* construction() {
  const permits = new Map<string, Entry & { types: Set<string> }>()
  for await (const r of rows("dob")) {
    const date = r.issued_date!.slice(0, 10)
    const sourceId = `${r.work_permit}:${r.sequence_number}:${date}`
    const entry = permits.get(sourceId) ?? {
      sourceId,
      date,
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      title: "",
      detail: `DOB NOW · ${r.permit_status}`,
      types: new Set<string>(),
    }
    if (r.work_type) entry.types.add(clean(r.work_type))
    permits.set(sourceId, entry)
  }
  for (const { types, ...entry } of permits.values())
    yield { ...entry, title: [...types].sort().join(", ") || "DOB permit" }
}
function legacy(r: Row) {
  const date = r.issuance_date!.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, "$3-$1-$2")
  return {
    sourceId: r.permit_si_no!,
    date,
    latitude: Number(r.gis_latitude),
    longitude: Number(r.gis_longitude),
    title: `DOB permit · ${[r.permit_type, r.work_type].filter(Boolean).join(" / ")}`,
    detail: `Legacy DOB · ${r.permit_status}`,
  }
}
async function* entries(key: keyof typeof agencies): AsyncGenerator<Entry | undefined> {
  if (key === "dob") yield* construction()
  else
    for await (const row of rows(key))
      yield key === "legacy"
        ? legacy(row)
        : key === "parking"
          ? parking(row)
          : key === "roadwork"
            ? roadwork(row)
            : incident(row)
}
async function layer(name: string, keys: (keyof typeof agencies)[], limitations: string[]) {
  const fromInclusive = "2025-12-01",
    toExclusive = name === "incidents" ? "2026-10-01" : "2026-12-01"
  const file = await open(join(output!, name + ".ndjson"), "wx", 0o600)
  const hash = createHash("sha256")
  const ids = new Set<string>(),
    days = new Set<string>()
  let buffer = "",
    skipped = 0
  try {
    for (const key of keys) {
      const source = streetQueries[key][0]
      for await (const entry of entries(key)) {
        if (!entry || !valid(entry)) {
          skipped++
          continue
        }
        const { sourceId, date } = entry
        const id = name === "incidents" ? sourceId : source + ":" + sourceId
        if (!sourceId || ids.has(id) || !entry.title || !entry.detail)
          throw new Error(`Invalid or duplicate street entry ${id}`)
        ids.add(id)
        if (name !== "parking") {
          if (
            !date ||
            date < fromInclusive ||
            date >= toExclusive ||
            new Date(date).toISOString().slice(0, 10) !== date
          )
            throw new Error(`Street date outside coverage ${name} ${date}`)
          days.add(date)
        }
        const line = JSON.stringify({ ...entry, source }) + "\n"
        hash.update(line)
        buffer += line
        if (buffer.length > 1_000_000) {
          await file.writeFile(buffer)
          buffer = ""
        }
      }
    }
    await file.writeFile(buffer)
  } finally {
    await file.close()
  }
  if (!ids.size) throw new Error(`Empty street layer ${name}`)
  if (name === "incidents" && days.size !== 304)
    throw new Error("Incomplete NYPD release: expected daily reports through September 2026")
  console.log(name, ids.size, "excluded", skipped, "days", days.size)
  return {
    rows: ids.size,
    sha256: hash.digest("hex"),
    retrievedAt: keys
      .map((k) => times.get(k)!)
      .sort()
      .at(-1),
    sources: keys.map((key) => {
      const id = streetQueries[key][0]
      return {
        id,
        url: `https://data.cityofnewyork.us/d/${id}`,
        attribution: `NYC ${agencies[key]} via NYC Open Data`,
      }
    }),
    limitations: [...limitations, `${skipped} excluded after grouping due to location or scope.`],
    ...(name === "parking" ? {} : { fromInclusive, toExclusive }),
  }
}
if (import.meta.main) {
  if (!input || !output) throw new Error("Specify street source directory and new output directory")
  await mkdir(output, { mode: 0o700 })
  for await (const row of rows("blocks")) {
    const key = blockKey(row),
      point = geometry(row.wkt ?? "")
    if (!key || !point) continue
    const old = blocks.get(key)
    if (old === undefined) blocks.set(key, point)
    else if (
      old &&
      Math.hypot(
        (point.latitude - old.latitude) * 111000,
        (point.longitude - old.longitude) * 84000,
      ) > 100
    )
      blocks.set(key, null)
  }
  const manifest = {
    roadwork: await layer(
      "roadwork",
      ["roadwork"],
      [
        "Issue dates; permits do not establish active work. Most locations inferred from DOT street or intersection matches across years; approximate centers only.",
      ],
    ),
    construction: await layer(
      "construction",
      ["dob", "legacy"],
      [
        "Issuances including renewals; DOB NOW work types grouped per permit, sequence and issue date. Building points do not confirm work.",
      ],
    ),
    parking: await layer(
      "parking",
      ["parking"],
      [
        "Current DOT regulatory signs only, including street cleaning. No historical coverage, suspensions or guarantee of legal parking. Check posted signs.",
      ],
    ),
    incidents: await layer(
      "incidents",
      ["historic", "current"],
      [
        "October and November 2026 unavailable. NYPD report date, not occurrence date. Complaints are allegations; locations rounded to 0.001° and may be displaced.",
      ],
    ),
  }
  await writeFile(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n")
}
