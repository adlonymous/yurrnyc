import { afterAll, beforeAll, expect, it } from "vitest"
import { createLocalWorker } from "../scripts/local-worker"
import { initializeInspections, publishInspections } from "../scripts/inspection-import"

const runtime = createLocalWorker()
beforeAll(() => initializeInspections(runtime))
afterAll(() => runtime.dispose())
const period = { fromInclusive: "2025-01-01", toExclusive: "2026-01-01" }
const query = {
  city: "us-ny-nyc",
  capability: "rodent_inspections",
  area: { origin: { latitude: 40.7, longitude: -74 }, radiusMeters: 100 },
  period,
}
function request(input: unknown) {
  return runtime.dispatchFetch("http://localhost/v1/investigations", {
    method: "POST",
    body: JSON.stringify(input),
  })
}
async function investigate(input: unknown) {
  const response = await request(input)
  expect(response.status).toBe(200)
  return (await response.json()) as {
    queryId: string
    query: typeof query & { snapshotId: string }
    total: number
    nextCursor: string | null
    evidence: { sourceId: string }[]
  }
}
function source(rows: string[]) {
  return [
    {
      ...period,
      name: "fixture.csv",
      csv: Buffer.from([":id,latitude,longitude,inspection_date", ...rows].join("\n")),
    },
  ]
}
const event = (id: string) => `${id},40.7,-74,2025-01-01T00:00:00.000`

it("pins pagination across refreshes and keeps failed or repeated imports invisible", async () => {
  expect((await request(query)).status).toBe(503)
  const rows = Array.from({ length: 251 }, (_, i) => event(`id-${i}`))
  rows.push(
    "later,40.7,-74.0001,2025-02-01T00:00:00.000",
    "outside,40.7008,-73.999,2025-01-01T00:00:00.000",
  )
  const first = await publishInspections(runtime, source(rows), rows.length)
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  expect(await (await bucket.get(`inspections/${first}/0.csv`))?.text()).toBe(
    source(rows)[0]!.csv.toString(),
  )
  const page = await investigate(query)
  expect(page.query.snapshotId).toBe(first)
  expect(page.total).toBe(252)
  expect(page.evidence).toHaveLength(250)
  expect(
    (await investigate({ ...query, period: { ...period, toExclusive: "2025-02-01" } })).total,
  ).toBe(251)
  const db = await runtime.getD1Database("INSPECTIONS")
  await db.exec(
    "CREATE TRIGGER interrupt_publish BEFORE INSERT ON inspection_releases BEGIN SELECT RAISE(ABORT,'interrupted'); END;",
  )
  await expect(publishInspections(runtime, source([event("replacement")]), 1)).rejects.toThrow(
    "interrupted",
  )
  expect((await investigate(query)).query.snapshotId).toBe(first)
  await db.exec("DROP TRIGGER interrupt_publish")
  const second = await publishInspections(runtime, source([event("replacement")]), 1)
  expect(second).not.toBe(first)
  expect(await publishInspections(runtime, source(rows), rows.length)).toBe(first)
  await expect(publishInspections(runtime, source([event("x"), event("x")]), 2)).rejects.toThrow(
    "duplicated",
  )
  await expect(publishInspections(runtime, source([event("x")]), 2)).rejects.toThrow(
    "count mismatch",
  )
  const current = await investigate(query)
  expect(current.query.snapshotId).toBe(second)
  expect(current.total).toBe(1)
  const next = await investigate({ ...page.query, cursor: page.nextCursor })
  expect(next.queryId).toBe(page.queryId)
  expect(next.nextCursor).toBeNull()
  expect(next.evidence.map((e) => e.sourceId)).toEqual(["id-250", "later"])
  expect((await request({ ...current.query, cursor: page.nextCursor })).status).toBe(400)
  expect(
    (
      await request({
        ...page.query,
        cursor: page.nextCursor,
        area: { ...query.area, radiusMeters: 250 },
      })
    ).status,
  ).toBe(400)
  expect((await request({ ...query, snapshotId: "f".repeat(64) })).status).toBe(404)
  expect(
    (await request({ ...query, period: { ...period, fromInclusive: "2024-01-01" } })).status,
  ).toBe(422)
  expect(
    (await investigate({ ...query, period: { ...period, fromInclusive: "2025-02-01" } })).total,
  ).toBe(0)
})
it.each([
  { ...query, filters: { outcome: "active_rat_signs" } },
  { ...query, area: { ...query.area, radiusMeters: 501 } },
  { ...query, period: { ...period, fromInclusive: "2025-02-29" } },
  { ...query, cursor: "bad" },
  { ...query, cursor: "x".repeat(9000) },
])("rejects unsupported investigation parameters", async (input) => {
  expect((await request(input)).status).toBe(400)
})
