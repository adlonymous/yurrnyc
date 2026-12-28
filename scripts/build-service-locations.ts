import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { parseNycAddress, type NycAddressPoint } from "../apps/api/src/nyc-address.ts"
import type {
  ServiceInventory,
  ServiceLayer,
  ServiceLocation,
} from "../apps/api/src/service-locations.ts"
import { stagingDatabasePath } from "./staging-export.ts"

const runtime = process.env.NYC_LAYER_RUNTIME
if (!runtime) throw new Error("Set NYC_LAYER_RUNTIME to a restored NYC address database")
const db = new DatabaseSync(stagingDatabasePath(runtime, "address_points"), { readOnly: true })
const { version } = db
  .prepare("SELECT version FROM address_releases ORDER BY revision DESC LIMIT 1")
  .get() as { version: string }
const lookup = db.prepare("SELECT payload FROM address_points WHERE version=? AND lookup=?")
const dir = process.env.SERVICE_SNAPSHOT ?? `.alchemy/service-locations/${Date.now()}`
mkdirSync(dir, { recursive: true })
const hash = (s: string) => createHash("sha256").update(s).digest("hex")
const county = "upper(county) in ('KINGS','NEW YORK','BRONX','QUEENS','RICHMOND')"
const precinctUrl = "https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page"
const inputs = [
  ["FDNY firehouses", "data.cityofnewyork.us", "hc8x-tcnd", "1=1"],
  ["NYC Planning facilities", "data.cityofnewyork.us", "ji82-xba5", "factype='POLICE STATION'"],
  [
    "NYS Health facilities",
    "health.data.ny.gov",
    "vn5v-hh5r",
    `${county} and description in ('Hospital','Hospital Extension Clinic','Diagnostic and Treatment Center','Diagnostic and Treatment Center Extension Clinic','Off-Campus Emergency Department')`,
  ],
  [
    "NYS Health certification",
    "health.data.ny.gov",
    "2g9y-7kqm",
    `attribute_value='Emergency Department' and ${county}`,
  ],
  ["NYPD precincts", "", "precincts", ""],
] as const
const files = await Promise.all(
  inputs.map(async ([name, domain, id, where]) => {
    const url = domain
      ? `https://${domain}/resource/${id}.json?${new URLSearchParams({ $where: where, $limit: "5000" })}`
      : precinctUrl
    const file = `${dir}/${id}`
    let raw: string
    if (process.env.SERVICE_SNAPSHOT) raw = readFileSync(file, "utf8")
    else {
      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 YurrNYC facility inventory" },
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok) throw new Error(`${name}: ${response.status}`)
      raw = await response.text()
      writeFileSync(file, raw)
    }
    return {
      raw,
      source: { name, url: domain ? `https://${domain}/d/${id}` : url, hash: hash(raw) },
    }
  }),
)
const dateFile = `${dir}/retrieved`
if (!process.env.SERVICE_SNAPSHOT) writeFileSync(dateFile, new Date().toISOString())
const retrieved = readFileSync(dateFile, "utf8")
const sources = files.map((f) => f.source)
const rows = (i: number) => {
  const data = JSON.parse(files[i]!.raw) as Record<string, string>[]
  if (!Array.isArray(data) || !data.length || data.length >= 5000)
    throw new Error("Incomplete facility inventory")
  return data
}
const layers: ServiceInventory["layers"] = {
  firehouses: [],
  precincts: [],
  hospitals: [],
  emergency: [],
  clinics: [],
}
const excluded = { firehouses: 0, precincts: 0, hospitals: 0, emergency: 0, clinics: 0 }
function point(row: Record<string, string> | undefined, coordinateSource: string) {
  const latitude = Number(row?.latitude),
    longitude = Number(row?.longitude)
  if (latitude > 40.45 && latitude < 40.94 && longitude > -74.3 && longitude < -73.68)
    return { latitude, longitude, coordinateSource }
}
function exact(address: string) {
  const parsed = parseNycAddress(address)
  if (!parsed) return
  const matches = lookup
    .all(version, parsed.key)
    .map((r) => JSON.parse(String(r.payload)) as NycAddressPoint)
    .filter((p) => p.suffix === parsed.suffix)
  if (matches.length === 1)
    return {
      ...matches[0]!.location,
      coordinateSource: `NYC address point ${matches[0]!.addressPointId}`,
    }
}
function add(
  layer: ServiceLayer,
  site: Omit<ServiceLocation, "latitude" | "longitude" | "coordinateSource">,
  position: ReturnType<typeof point>,
) {
  if (!position) {
    excluded[layer]++
    console.warn("Unmapped", layer, site.name)
    return
  }
  if (!site.name || !site.id || !site.address || layers[layer].some((s) => s.id === site.id))
    throw new Error(`Invalid ${layer} record ${site.id}`)
  layers[layer].push({ ...site, ...position })
}
for (const r of rows(0))
  add(
    "firehouses",
    {
      id: r.facilityaddress!,
      name: r.facilityname!,
      kind: "FDNY firehouse",
      address: `${r.facilityaddress}, ${r.borough}`,
      phone: "",
    },
    point(r, "FDNY"),
  )
const police = rows(1)
// Reviewed alternate street names, house ranges and Queens hyphenation only.
const alternate: Record<string, string> = {
  "2271-89 8th Avenue": "2271 8 AVENUE",
  "168-02 P.O Edward Byrne Ave.": "168-02 91 AVENUE",
  "64-2 Catalpa Avenue": "64-02 CATALPA AVENUE",
  "34-16 Astoria Boulevard": "34-16 ASTORIA BOULEVARD",
}
for (const [, boro, body] of files[4]!.raw.matchAll(
  /class="subhead" colspan="3">([^<]+)<([\s\S]+?)(?=class="subhead"|<\/tbody>)/g,
)) {
  for (const [, path, name, phone, raw] of body!.matchAll(
    /data-label="Precinct"><a href="(\/site\/nypd\/bureaus\/patrol\/precincts\/[\w-]+\.page)">([^<]+)<\/a><\/td>\s*<td [^>]+>([^<]+)<\/td>\s*<td data-label="Address">([^<]+)</g,
  )) {
    const address = `${raw!.replaceAll("&amp;", "&")}, ${boro}`
    const matches = police.filter(
      (r) =>
        alternate[raw!] &&
        r.address === alternate[raw!] &&
        r.policeprct === String(parseInt(name!)) &&
        r.boro === boro!.toUpperCase(),
    )
    add(
      "precincts",
      {
        id: path!,
        name: name!,
        phone: phone!,
        kind: "NYPD station",
        address,
        page: new URL(path!, precinctUrl).href,
      },
      exact(address) ?? (matches.length === 1 ? point(matches[0], "NYC Planning") : undefined),
    )
  }
}
if (
  layers.precincts.length + excluded.precincts !==
    files[4]!.raw.split('data-label="Address"').length - 1 ||
  layers.precincts.length < 70
)
  throw new Error("Review NYPD directory layout")
const certified = new Set(rows(3).map((r) => r.fac_id!))
const boroughs: Record<string, string> = {
  "New York": "Manhattan",
  Kings: "Brooklyn",
  Richmond: "Staten Island",
}
// Multiple operators may be listed for a single facility. Never count them as separate sites.
const seen = new Map<string, string>()
for (const r of rows(2)) {
  const identity = JSON.stringify([
    r.facility_name,
    r.description,
    r.address1,
    r.county,
    r.latitude,
    r.longitude,
    r.fac_phone,
  ])
  if (seen.has(r.fac_id!)) {
    if (seen.get(r.fac_id!) !== identity) throw new Error(`Conflicting facility rows: ${r.fac_id}`)
    continue
  }
  seen.set(r.fac_id!, identity)
  const address = `${r.address1}, ${boroughs[r.county!] ?? r.county}`
  const position = point(r, "NYS Health") ?? exact(address)
  const site = {
    id: r.fac_id!,
    name: r.facility_name!,
    kind: r.description!,
    phone: r.fac_phone ?? "",
    address,
    emergency: certified.delete(r.fac_id!),
  }
  if (site.emergency) add("emergency", site, position)
  if (site.kind !== "Off-Campus Emergency Department")
    add(site.kind === "Hospital" ? "hospitals" : "clinics", site, position)
}
if (certified.size) throw new Error("Unmatched emergency department certificates")
db.close()
const snapshot = hash(JSON.stringify({ sources, version, layers, excluded }))
const inventory: ServiceInventory = { snapshot, retrieved, sources, layers, excluded }
const out = "apps/api/dist/public/nyc"
mkdirSync(out, { recursive: true })
writeFileSync(`${out}/services.json`, JSON.stringify(inventory))
console.log(
  dir,
  snapshot,
  Object.entries(layers).map(([k, v]) => [k, v.length]),
  excluded,
)
