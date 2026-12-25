import { it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { addressNeighborhood } from "../apps/api/explorer/address-neighborhood"

it("matches the Albemarle address point to the pinned NYC statistical neighborhood", () => {
  const areas = JSON.parse(
    gunzipSync(readFileSync("apps/api/explorer/nyc-nta-2020.bin")).toString(),
  )
  expect(addressNeighborhood(areas, -73.961410715886, 40.647274873687, "Brooklyn")).toBe("Flatbush")
  expect(addressNeighborhood(areas, -73.961410715886, 40.647274873687, "Queens")).toBeUndefined()
  expect(addressNeighborhood(areas, -74.007, 40.713, "Manhattan")).toBeTruthy()
})
