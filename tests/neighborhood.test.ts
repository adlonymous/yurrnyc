import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import type { NeighborhoodManifest, NeighborhoodRecord } from "../apps/api/src/neighborhood-layers"
import { publishAddresses } from "../scripts/address-import"
import { initializeInspections } from "../scripts/inspection-import"
import { createLocalWorker } from "../scripts/local-worker"
import { importNeighborhood } from "../scripts/neighborhood-import"

const runtime = createLocalWorker()
const directory = mkdtempSync(join(tmpdir(), "neighborhood-"))
const retrievedAt = "2026-12-21T00:00:00Z"
const coverage = { fromInclusive: "2025-01-01", toExclusive: "2026-01-01" }
const period = { fromInclusive: "2025-03-01", toExclusive: "2025-04-01" }
const point = {
  latitude: 40.7,
  longitude: -74,
  source: "city",
  sourceId: "1",
  title: "Playground",
  detail: "Open",
}
const event = { ...point, date: period.fromInclusive }

function loadLayer(
  layer: string,
  records: NeighborhoodRecord[],
  overrides: Partial<NeighborhoodManifest> = {},
) {
  const bytes = records.map((record) => JSON.stringify(record)).join("\n") + "\n"
  const manifest: NeighborhoodManifest = {
    rows: records.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    retrievedAt,
    sources: [{ id: point.source, url: "https://example.org/data", attribution: "City" }],
    limitations: [],
    ...overrides,
  }
  writeFileSync(join(directory, `${layer}.ndjson`), bytes)
  writeFileSync(join(directory, "manifest.json"), JSON.stringify({ [layer]: manifest }))
  return importNeighborhood(runtime, directory)
}

const loadAddress = (latitude: number) =>
  publishAddresses(
    runtime,
    Buffer.from(
      "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom\n" +
        `1,5,4,,GARDEN ST,10314,5110999,POINT (-74 ${latitude})`,
    ),
    Buffer.from("bin,doitt_id,base_bbl,mappluto_bbl\n5110999,99,5000100001,5000107501"),
    retrievedAt,
    { points: 1, footprints: 1 },
  )

const origin = { address: "4 Garden Street, Staten Island" }
let addressVersion: string
beforeAll(async () => {
  await initializeInspections(runtime)
  addressVersion = await loadAddress(point.latitude)
  await loadLayer("recreation", [point])
})
afterAll(async () => {
  rmSync(directory, { recursive: true, force: true })
  await runtime.dispose()
})

const ask = (overrides: object = {}) =>
  runtime.dispatchFetch("http://localhost/v1/neighborhood", {
    method: "POST",
    body: JSON.stringify({
      layer: "recreation",
      origin: { ...origin, addressVersion },
      radiusMeters: 100,
      period,
      ...overrides,
    }),
  })

it("returns undated inventory independently of the requested period", async () => {
  const response = await ask({ period: { fromInclusive: "2000-01-01", toExclusive: "2000-01-02" } })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    total: 1,
    evidence: [{ ...point, distanceMeters: 0 }],
    nextCursor: null,
  })
})

it("offers only the selected amenities snapshot for ODbL reuse", async () => {
  const { amenities } = await loadLayer("amenities", [point])
  const response = await runtime.dispatchFetch(`http://localhost/v1/amenities/${amenities}.ndjson`)
  expect(response.headers.get("Link")).toContain("odbl")
  expect(await response.text()).toBe(JSON.stringify(point) + "\n")
  expect(
    (await runtime.dispatchFetch(`http://localhost/v1/amenities/${"a".repeat(64)}.ndjson`)).status,
  ).toBe(404)
})

it("filters by calendar day and exact radius before paging and replays both release pins", async () => {
  const matches = Array.from({ length: 251 }, (_, i) => ({
    ...event,
    sourceId: String(i),
    latitude: point.latitude + i * 0.000003,
  }))
  const { incidents } = await loadLayer(
    "incidents",
    [
      { ...event, sourceId: "early", date: "2025-02-28" },
      { ...event, sourceId: "late", date: period.toExclusive },
      // Inside the search rectangle, outside the 100 m circle.
      { ...event, sourceId: "corner", latitude: 40.7007, longitude: -73.9992 },
      ...matches.toReversed(),
    ],
    coverage,
  )
  const response = await ask({ layer: "incidents", origin })
  expect(response.status).toBe(200)
  const first = (await response.json()) as {
    query: { snapshotId: string; origin: typeof origin }
    queryId: string
    evidence: NeighborhoodRecord[]
    nextCursor: string
  }
  expect(first).toMatchObject({
    query: { snapshotId: incidents, origin: { addressVersion, addressPointId: "1" } },
    manifest: { ...coverage, rows: 254 },
    total: 251,
    nextCursor: `${first.queryId}:250`,
  })
  expect(first.evidence.map((row) => row.sourceId)).toEqual(
    matches.slice(0, 250).map((row) => row.sourceId),
  )
  expect(first.evidence[0]).not.toHaveProperty("distanceMeters")
  expect(
    await (
      await ask({
        layer: "incidents",
        period: { fromInclusive: "2026-03-01", toExclusive: "2026-04-01" },
      })
    ).json(),
  ).toMatchObject({ coverage: "unavailable" })
  const next = { ...first.query, cursor: first.nextCursor }
  expect((await ask({ ...next, radiusMeters: 200 })).status).toBe(400)
  expect((await ask({ ...next, cursor: `${first.queryId}:500` })).status).toBe(400)
  expect((await ask({ snapshotId: incidents })).status).toBe(404)

  await loadLayer("incidents", [{ ...event, sourceId: "replacement" }], coverage)
  expect(await (await ask({ layer: "incidents" })).json()).toMatchObject({
    total: 1,
    evidence: [{ sourceId: "replacement" }],
  })
  await loadAddress(40.8)
  expect(await (await ask({ layer: "incidents", origin })).json()).toMatchObject({ total: 0 })
  expect(await (await ask(first.query)).json()).toEqual(first)
  expect(await (await ask(next)).json()).toMatchObject({
    queryId: first.queryId,
    total: 251,
    evidence: [{ sourceId: "250" }],
    nextCursor: null,
  })
})

it.each([
  { layer: "unsupported" },
  { snapshotId: "invalid" },
  { radiusMeters: 99 },
  { radiusMeters: 501 },
  { period: { ...period, fromInclusive: "2025-02-29" } },
  { period: { ...period, toExclusive: period.fromInclusive } },
])("rejects invalid neighborhood query %j", async (input) => {
  expect((await ask(input)).status).toBe(400)
})

it("rejects unsupported layers and corrupt manifests before publication", async () => {
  await expect(loadLayer("unsupported", [point])).rejects.toThrow("Invalid neighborhood manifest")
  await expect(loadLayer("parking", [point], { sources: [] })).rejects.toThrow(
    "Invalid neighborhood manifest",
  )
  await expect(loadLayer("parking", [point], { sha256: "0".repeat(64) })).rejects.toThrow(
    "Neighborhood checksum mismatch",
  )
  await expect(loadLayer("parking", [point], { rows: 2 })).rejects.toThrow(
    "Neighborhood row count mismatch",
  )
  expect((await ask({ layer: "parking" })).status).toBe(404)
})

it.each([
  { ...event, source: "undeclared" },
  { ...event, sourceId: "" },
  { ...event, sourceId: "first" },
  { ...event, date: "2025-02-29" },
  { ...event, date: "2024-12-31" },
  { ...event, date: coverage.toExclusive },
  point,
  { ...event, latitude: 41.5 },
  { ...event, longitude: -75 },
])("rejects the entire layer for an invalid record %j", async (record) => {
  const valid = { ...event, sourceId: "first" }
  await expect(loadLayer("roadwork", [valid, record], coverage)).rejects.toThrow(
    "Invalid neighborhood record",
  )
  expect((await ask({ layer: "roadwork" })).status).toBe(404)
})
