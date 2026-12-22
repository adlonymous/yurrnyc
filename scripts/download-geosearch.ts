import { readFileSync, writeFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { normalizeListingAddress, parseNycAddress } from "../apps/api/src/nyc-address.ts"

// Only submit explicitly supplied public addresses. No browser history or private searches.
const [input, output] = process.argv.slice(2)
if (!input || !output)
  throw new Error("Provide a public JSON address list and a new output filename")
const records: { address: string }[] = JSON.parse(readFileSync(input, "utf8"))
const addresses = [...new Set(records.map((r) => normalizeListingAddress(r.address)))]
const results = []
for (const address of addresses) {
  if (!parseNycAddress(address)) throw new Error(`Unsupported public address: ${address}`)
  const url = new URL("https://geosearch.planninglabs.nyc/v2/search")
  url.searchParams.set("text", address)
  url.searchParams.set("size", "5")
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`GeoSearch failed: ${response.status}`)
  const data = (await response.json()) as {
    features: {
      properties: {
        name: string
        borough: string
        postalcode: string
        addendum?: { pad?: { bin: string; bbl: string; version: string } }
      }
      geometry: { coordinates: number[] }
    }[]
  }
  results.push({
    address,
    candidates: data.features.map(({ properties: p, geometry }) => ({
      name: p.name,
      borough: p.borough,
      zip: p.postalcode,
      ...p.addendum?.pad,
      coordinates: geometry.coordinates,
    })),
  })
  await delay(350)
}
writeFileSync(output, JSON.stringify(results, null, 2) + "\n", { flag: "wx" })
