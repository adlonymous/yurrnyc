import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { parse } from "csv-parse"
import type { ZillowRelease, ZipPolygon } from "../apps/api/src/zillow-market.ts"

// Monthly releases are revised in place upstream. Require explicit review before changing a pin.
const sources = {
  rent: {
    url: "https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv",
    sha256: "36e2f6339cced1284281b31ae8917fb37f63359239a25d70de882813d8f39a9b",
  },
  home: {
    url: "https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
    sha256: "3e2da5434c33e5826d436de4c8dfbe6f115f821decfd8513bacd19120f79873e",
  },
  boundaries: {
    url: "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query?geometry=-74.27,40.47,-73.68,40.93&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects&outFields=GEOID&returnGeometry=true&geometryPrecision=5&f=geojson",
    sha256: "12c8a3853b93cda8dbd55c5cd77b5945575dfd7c8637be9219c6873021f8c38b",
  },
}
const inputs = process.env.ZILLOW_INPUTS
async function read(key: keyof typeof sources) {
  const { url, sha256 } = sources[key]
  const path = key === "boundaries" ? "zillow-zcta.geojson" : `zillow-${key}-full.csv`
  const bytes = inputs
    ? readFileSync(join(inputs, path))
    : Buffer.from(await (await fetch(url)).arrayBuffer())
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw new Error(`Zillow market input changed: ${key}. Review the release before updating.`)
  return bytes
}
const dates = Array.from({ length: 13 }, (_, i) =>
  new Date(Date.UTC(2025, 11 + i, 0)).toISOString().slice(0, 10),
)
const markets: ZillowRelease["markets"] = {}
const counties = new Set([
  "New York County",
  "Kings County",
  "Queens County",
  "Bronx County",
  "Richmond County",
])
async function series(key: "home" | "rent") {
  const csv = parse({ columns: true, bom: true, skip_empty_lines: true })
  const bytes = await read(key)
  // Let the parser apply backpressure instead of materializing every national row.
  const { Readable } = await import("node:stream")
  Readable.from(
    (function* () {
      for (let i = 0; i < bytes.length; i += 65536) yield bytes.subarray(i, i + 65536)
    })(),
  ).pipe(csv)
  let count = 0
  for await (const row of csv) {
    if (row.State !== "NY" || !counties.has(row.CountyName)) continue
    const zip = row.RegionName
    if (!/^\d{5}$/.test(zip) || markets[zip]?.[key])
      throw new Error("Invalid or duplicate Zillow ZIP")
    const market = (markets[zip] ??= {})
    market[key] = dates.map((date) => {
      if (row[date] === "") return null
      const value = Number(row[date])
      if (!Number.isFinite(value) || value <= 0)
        throw new Error(`Invalid Zillow ${key} ${zip} ${date}`)
      return value
    })
    count++
  }
  if (count !== (key === "rent" ? 152 : 177)) throw new Error(`Incomplete NYC Zillow ${key} series`)
}
const [geo] = await Promise.all([read("boundaries"), series("home"), series("rent")])
const polygons: ZipPolygon[] = []
for (const { geometry, properties } of JSON.parse(geo.toString()).features) {
  const zip = properties.GEOID
  if (!markets[zip]) continue
  for (const rings of geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates) {
    const xs = rings[0].map(([x]: number[]) => x),
      ys = rings[0].map((p: number[]) => p[1])
    polygons.push({
      zip,
      rings,
      bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    })
  }
}
const mapped = new Set(polygons.map((p) => p.zip))
const missing = Object.keys(markets).filter((zip) => !mapped.has(zip))
if (missing.join(",") !== "10118") throw new Error("Unexpected NYC ZCTA coverage")
const dir = "apps/api/dist/public/nyc"
mkdirSync(dir, { recursive: true })
for (const [file, data] of [
  ["zillow-zcta", polygons],
  ["zillow-market", { markets, dates, sources }],
] as const) {
  const path = join(dir, `${file}.bin`)
  writeFileSync(path + ".tmp", gzipSync(JSON.stringify(data)))
  renameSync(path + ".tmp", path)
}
console.log({ through: dates.at(-1), mapped: mapped.size, missing })
