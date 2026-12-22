import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"

type Place = {
  source: string
  sourceId: string
  latitude: number
  longitude: number
  title: string
  detail: string
}
type Source = { id: string; url: string; attribution: string }

const directory = process.env.NYC_PLACES_DIR
if (!directory) throw new Error("Set NYC_PLACES_DIR to a new private directory")
const cache = process.env.NYC_PLACES_INPUTS ?? `${directory}-inputs`
const replay = Boolean(process.env.NYC_PLACES_INPUTS)
if (!replay) await mkdir(cache)

function socrata(id: string, attribution: string, host = "data.cityofnewyork.us") {
  return { id, attribution, url: `https://${host}/resource/${id}.json?$limit=50000` }
}
const mta = socrata(
  "i9wp-a4ja",
  "Metropolitan Transportation Authority · Subway Entrances and Exits: 2024",
  "data.ny.gov",
)
const parks = socrata("enfh-gkve", "NYC Parks · Parks Properties")
const sports = socrata("qnem-b8re", "NYC Parks · Athletic Facilities")
const boroughs = socrata("gthc-hcne", "NYC Department of City Planning · Borough Boundaries")
const osm = {
  id: "osm-new-york",
  url: "https://download.geofabrik.de/north-america/us/new-york/new-york-261221.osm.pbf",
  attribution:
    "© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright · Geofabrik extract",
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) })
  if (!response.ok) throw new Error(`Place source HTTP ${response.status}: ${url}`)
  return response
}

async function acquire(source: Source, minimum: number) {
  const file = source === osm ? "new-york.osm.pbf" : `${source.id}.json`
  const path = join(cache, file)
  if (!replay) {
    const response = await download(source.url)
    if (!response.body) throw new Error(`Empty places download: ${file}`)
    await pipeline(response.body, createWriteStream(path, { flags: "wx" }))
  }
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  const sha256 = hash.digest("hex")
  if (source === osm) {
    if (sha256 !== "9849282fbaf7c348c4bf09cef775996684ce57d335dbc58274fd89379e545001")
      throw new Error("Unexpected New York OSM snapshot")
  } else {
    const rows = JSON.parse(await readFile(path, "utf8"))
    if (!Array.isArray(rows) || rows.length < minimum || rows.length >= 50000)
      throw new Error(`Unexpected places input size: ${file}`)
    if (!replay) {
      const count = await download(source.url.replace("$limit=50000", "$select=count(*)"))
      if (Number((await count.json())[0].count) !== rows.length)
        throw new Error(`Incomplete places input: ${file}`)
    }
  }
  return { file, sha256, retrievedAt: (await stat(path)).mtime.toISOString() }
}

const inputs = await Promise.all([
  acquire(mta, 2000),
  acquire(parks, 1900),
  acquire(sports, 6000),
  acquire(boroughs, 5),
  acquire(osm, 0),
])
const receipt = join(cache, "inputs.json")
if (replay) {
  const saved = JSON.parse(await readFile(receipt, "utf8"))
  for (const input of inputs) {
    const original = saved.find((item: typeof input) => item.file === input.file)
    if (original?.sha256 !== input.sha256)
      throw new Error(`Place input checksum mismatch: ${input.file}`)
    input.retrievedAt = original.retrievedAt
  }
} else await writeFile(receipt, JSON.stringify(inputs, null, 2))

const transit: Place[] = []
for (const row of JSON.parse(await readFile(join(cache, `${mta.id}.json`), "utf8"))) {
  if (row.entry_allowed === "NO") continue
  if (row.entry_allowed !== "YES" || !row.station_id || !row.entrance_type || !row.daytime_routes)
    throw new Error("Invalid MTA entrance")
  const latitude = Number(row.entrance_latitude)
  const longitude = Number(row.entrance_longitude)
  transit.push({
    source: mta.id,
    sourceId: `${row.station_id}:${latitude}:${longitude}:${row.entrance_type}`,
    latitude,
    longitude,
    title: row.stop_name,
    detail: `${row.entrance_type} · ${row.daytime_routes}`,
  })
}
const output = execFileSync(
  "uv",
  ["run", "--no-project", join(import.meta.dirname, "extract-places.py"), cache],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
)
const geometryPlaces: Place[] = output
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line))
const amenities = geometryPlaces.filter((row) => row.source === osm.id)
const recreation = geometryPlaces.filter((row) => row.source !== osm.id)
for (const category of ["Grocery", "Pharmacy", "Laundry", "Laundromat"])
  if (!amenities.some((row) => row.detail.startsWith(category)))
    throw new Error(`Missing amenity: ${category}`)
if (!recreation.some((row) => row.detail.startsWith("Basketball court")))
  throw new Error("Missing basketball courts")

async function publish(
  layer: string,
  rows: Place[],
  minimum: number,
  sources: Source[],
  limitations: string[],
) {
  if (rows.length < minimum) throw new Error(`Incomplete place layer: ${layer}`)
  const keyed = new Map<string, Place>()
  for (const row of rows) {
    const key = `${row.source}:${row.sourceId}`
    if (
      !sources.some((source) => source.id === row.source) ||
      keyed.has(key) ||
      ![row.sourceId, row.title, row.detail].every(
        (value) => typeof value === "string" && value.trim(),
      ) ||
      !(
        Number.isFinite(row.latitude) &&
        Number.isFinite(row.longitude) &&
        row.latitude >= 40.48 &&
        row.latitude <= 40.93 &&
        row.longitude >= -74.27 &&
        row.longitude <= -73.69
      )
    )
      throw new Error(`Invalid or duplicate place: ${key}`)
    keyed.set(key, row)
  }
  const bytes = Array.from(keyed.keys())
    .sort()
    .map((key) => JSON.stringify(keyed.get(key)) + "\n")
    .join("")
  await writeFile(join(directory!, `${layer}.ndjson`), bytes)
  const retrievedAt = inputs
    .filter((input) =>
      sources.some(
        (source) => input.file === (source === osm ? "new-york.osm.pbf" : `${source.id}.json`),
      ),
    )
    .map((item) => item.retrievedAt)
    .sort()
    .at(-1)
  console.log(layer, rows.length)
  return {
    rows: rows.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    retrievedAt,
    sources,
    limitations,
  }
}
await mkdir(directory)
const manifest = {
  transit: await publish(
    "transit",
    transit,
    1900,
    [mta],
    [
      "MTA 2024 subway and Staten Island Railway entry points. Exit-only locations excluded.",
      "Daytime routes and entrance types do not establish current service, step-free access or elevator status.",
    ],
  ),
  recreation: await publish(
    "recreation",
    recreation,
    7000,
    [parks, sports],
    [
      "Approximate points inside NYC Parks properties and active athletic facilities. Distances to entrances may differ substantially.",
      "Properties can include non-recreational land. Access, hours, permits and condition are unverified.",
    ],
  ),
  amenities: await publish(
    "amenities",
    amenities,
    1000,
    [osm, boroughs],
    [
      "OpenStreetMap coverage varies. Businesses may be missing, duplicated or closed.",
      "Grocery includes convenience stores and produce shops. Self-service is unknown for some laundries.",
      "Mapped points or area entrances where tagged; otherwise approximate interior points.",
    ],
  ),
}
await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2))
