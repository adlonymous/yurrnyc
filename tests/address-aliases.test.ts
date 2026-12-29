import { gzipSync } from "node:zlib"
import { expect, it } from "vitest"
import { addressAliases, validateGeoSearch } from "../scripts/address-aliases"

async function collectAliases(rows: ReturnType<typeof addressAliases>) {
  const result = []
  for await (const row of rows) result.push(row)
  return result
}

const address = "12-35 Main Street, Queens"
const candidate = {
  name: "12-35 MAIN ST",
  borough: "Queens",
  bin: "4012345",
  bbl: "4000010001",
  zip: "11101",
  version: "26d",
  coordinates: [-73.95, 40.74] as [number, number],
}
it("rejects dropped hyphens, unrelated boroughs, conflicting BINs and invalid GeoSearch locations", () => {
  for (const change of [
    { name: "1235 Main St" },
    { borough: "Brooklyn" },
    { bin: "4000000" },
    { bbl: "3000010001" },
    { coordinates: [0, 0] as [number, number] },
  ]) {
    expect(
      validateGeoSearch({ address, candidates: [{ ...candidate, ...change }] }),
    ).toBeUndefined()
  }
  expect(
    validateGeoSearch({ address: address + " 11102", candidates: [candidate] }),
  ).toBeUndefined()
  expect(
    validateGeoSearch({ address, candidates: [candidate, { ...candidate, bin: "4012346" }] }),
  ).toBeUndefined()
  expect(validateGeoSearch({ address, candidates: [candidate] })).toMatchObject({ bin: "4012345" })
})
it("preserves local keys, vetoes PAD conflicts and requires corroboration for approximate coordinates", async () => {
  const pad = gzipSync(
    [
      "borough,number,street,bin,bbl,zip,kind",
      "4,12-31,MAIN ST,4012345,4000010001,11101,single",
      "4,12-33,MAIN ST,4012345,4000010001,11101,range",
      "4,12-33,MAIN ST,4012346,4000010001,11101,range",
      "4,12-35,MAIN ST,4012345,4000010001,11101,vanity",
    ].join("\n"),
  )
  const exact = new Set(["4:12-31:MAIN ST"])
  const locations = new Map([["4012345", { longitude: -73.95, latitude: 40.74 }]])
  const aliases = await collectAliases(addressAliases({ pad }, exact, locations, new Map()))
  expect(aliases).toMatchObject([["4:12-35:MAIN ST", { alias: { kind: "vanity", method: "pad" } }]])
  expect(await collectAliases(addressAliases({ pad }, exact, new Map(), new Map()))).toEqual([])
  const geosearch = Buffer.from(JSON.stringify([{ address, candidates: [candidate] }]))
  expect(
    await collectAliases(addressAliases({ pad, geosearch }, exact, new Map(), new Map())),
  ).toMatchObject([
    ["4:12-35:MAIN ST", { alias: { coordinateSource: "geosearch", geosearchVersion: "26d" } }],
  ])
})
