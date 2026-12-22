import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createLocalWorker } from "./local-worker.ts"
import { initializeInspections, importCityInspections } from "./inspection-import.ts"
import reference from "../catalog/research/nyc-spatial-reference.json" with { type: "json" }

assert(process.env.NYC_CITY_DIR, "Set NYC_CITY_DIR to the frozen CSV directory")
const runtime = createLocalWorker()
try {
  await initializeInspections(runtime)
  const snapshotId = await importCityInspections(runtime, process.env.NYC_CITY_DIR)
  let pages = 0,
    cases = 0
  for (const { latitude, longitude, expected } of reference.origins) {
    for (const test of expected) {
      const ids: string[] = []
      let cursor: string | undefined
      do {
        const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
          method: "POST",
          body: JSON.stringify({
            city: "us-ny-nyc",
            capability: "rodent_inspections",
            snapshotId,
            cursor,
            area: { origin: { latitude, longitude }, radiusMeters: test.radiusMeters },
            period: { fromInclusive: "2021-12-01", toExclusive: "2026-12-01" },
          }),
        })
        assert.equal(response.status, 200)
        const page = (await response.json()) as {
          total: number
          nextCursor: string | null
          evidence: { sourceId: string }[]
        }
        assert.equal(page.total, test.count)
        assert.equal(page.evidence.length, Math.min(250, test.count - ids.length))
        ids.push(...page.evidence.map((r) => r.sourceId))
        cursor = page.nextCursor ?? undefined
        assert.equal(Boolean(cursor), ids.length < test.count)
        pages++
      } while (cursor)
      assert.equal(
        createHash("sha256").update(ids.sort().join("\n")).digest("hex"),
        test.idSetSha256,
      )
      cases++
    }
  }
  console.log({ snapshotId, cases, pages })
} finally {
  await runtime.dispose()
}
