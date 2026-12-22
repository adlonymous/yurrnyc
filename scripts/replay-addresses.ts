import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse } from "csv-parse/sync"
import { createLocalWorker } from "./local-worker.ts"
import { importNycAddresses } from "./address-import.ts"
import { initializeInspections, importCityInspections } from "./inspection-import.ts"
import type { NycAddressPoint } from "../apps/api/src/nyc-address.ts"

assert(process.env.NYC_ADDRESS_DIR && process.env.NYC_CITY_DIR)
const runtime = createLocalWorker()
try {
  await initializeInspections(runtime)
  const addressVersion = await importNycAddresses(runtime, process.env.NYC_ADDRESS_DIR)
  const snapshotId = await importCityInspections(runtime, process.env.NYC_CITY_DIR)
  console.log({ addressVersion, snapshotId })
  const load = (file: string): Record<string, string>[] =>
    parse(readFileSync(`catalog/research/${file}.csv`), { columns: true })
  const suffixes = load("nyc-geosearch-suffixes")
  const tests = [
    ...load("nyc-residential-geosearch").map((r) => ({
      address: r.query,
      bin: r.nycha_bin,
      bbl: r.nycha_bbl,
      point: undefined,
    })),
    ...load("nyc-geosearch").map((r) => ({
      address: suffixes.find((s) => s.addresspointid === r.addresspointid)?.query ?? r.query,
      bin: r.expected_bin,
      bbl: undefined,
      point: r.addresspointid,
    })),
  ]
  let matched = 0,
    ambiguous = 0
  for (const test of tests) {
    const input = {
      city: "us-ny-nyc",
      capability: "rodent_inspections",
      area: { origin: { address: test.address, addressVersion }, radiusMeters: 250 },
      period: { fromInclusive: "2021-12-01", toExclusive: "2026-12-01" },
      snapshotId,
    }
    const ask = async (body: unknown) =>
      runtime.dispatchFetch("http://localhost/v1/investigations", {
        method: "POST",
        body: JSON.stringify(body),
      })
    let response = await ask(input)
    if (response.status === 409 && test.point) {
      ambiguous++
      response = await ask({
        ...input,
        area: { ...input.area, origin: { ...input.area.origin, addressPointId: test.point } },
      })
    }
    if (!response.ok) {
      console.warn(test.address, response.status)
      continue
    }
    const result = (await response.json()) as {
      resolution: NycAddressPoint
      query: unknown
      queryId: string
      total: number
    }
    assert.equal(result.resolution.bin, test.bin, test.address)
    if (test.bbl)
      assert(
        result.resolution.footprints.some(
          (f) => f.mapPlutoBbl === test.bbl || f.baseBbl === test.bbl,
        ),
        test.address,
      )
    if (test.point) assert.equal(result.resolution.addressPointId, test.point, test.address)
    const replay = await ask(result.query)
    assert.deepEqual(await replay.json(), result)
    if (test.bin === "1084093") console.log({ address: test.address, total: result.total })
    matched++
  }
  console.log({ matched, ambiguous, total: tests.length })
  assert.equal(matched, tests.length)
} finally {
  await runtime.dispose()
}
