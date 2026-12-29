import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { gzipSync } from "node:zlib"

// NYC DCP 2020 Neighborhood Tabulation Areas, downloaded December 24, 2026.
const url = "https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson?$limit=500"
const bytes = process.argv[2]
  ? readFileSync(process.argv[2])
  : Buffer.from(await (await fetch(url)).arrayBuffer())
if (
  createHash("sha256").update(bytes).digest("hex") !==
  "6d8f5ee8654ad1ffd6ea3975d50287102b2e98375c641bcd9dc23705a82edfc8"
)
  throw new Error("NYC neighborhood boundaries changed; review before updating")
const areas = []
for (const { properties, geometry } of JSON.parse(bytes.toString()).features) {
  if (geometry.type !== "MultiPolygon") throw new Error("Expected NYC neighborhood multipolygon")
  for (const rings of geometry.coordinates) {
    const xs = rings[0].map(([x]: number[]) => x),
      ys = rings[0].map((p: number[]) => p[1])
    areas.push({
      name: properties.ntaname,
      borough: properties.boroname,
      bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      rings,
    })
  }
}
writeFileSync("apps/api/explorer/nyc-nta-2020.bin", gzipSync(JSON.stringify(areas)))
