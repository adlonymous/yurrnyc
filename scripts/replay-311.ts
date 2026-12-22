import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createLocalWorker } from "./local-worker.ts"
import { initializeInspections } from "./inspection-import.ts"
import { importServiceRequests } from "./service-request-import.ts"
import { hpdPeriod } from "./hpd-sources.ts"
import reference from "../catalog/research/nyc-spatial-reference.json" with { type: "json" }

assert(process.env.NYC_311_DIR)
const tests: {
  bin: string
  radius: number
  count: number
  sha256: string
  topics: Record<string, number>
}[] = JSON.parse(readFileSync("catalog/research/nyc-311-reference.json", "utf8"))
assert.equal(tests.length, 15)
const runtime = createLocalWorker()
try {
  await initializeInspections(runtime)
  const snapshotId = await importServiceRequests(runtime, process.env.NYC_311_DIR)
  let pages = 0
  for (const test of tests) {
    const { latitude, longitude } = reference.origins.find((o) => o.bin === test.bin)!
    const ids: string[] = []
    let cursor: string | undefined
    do {
      const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
        method: "POST",
        body: JSON.stringify({
          city: "us-ny-nyc",
          capability: "service_requests",
          area: { origin: { latitude, longitude }, radiusMeters: test.radius },
          period: hpdPeriod,
          snapshotId,
          cursor,
        }),
      })
      assert.equal(response.status, 200)
      const page = (await response.json()) as {
        total: number
        summary: Record<string, number>
        snapshot: { stats: object }
        evidence: { sourceId: string }[]
        nextCursor: string | null
      }
      if (!pages) console.log({ snapshotId, stats: page.snapshot.stats })
      assert.equal(page.total, test.count)
      assert.deepEqual(page.summary, {
        noise: 0,
        sanitation: 0,
        street_conditions: 0,
        illegal_parking: 0,
        ...test.topics,
      })
      assert.equal(page.evidence.length, Math.min(250, test.count - ids.length))
      ids.push(...page.evidence.map((e) => e.sourceId))
      cursor = page.nextCursor ?? undefined
      assert.equal(Boolean(cursor), ids.length < test.count)
      pages++
    } while (cursor)
    assert.equal(createHash("sha256").update(ids.sort().join("\n")).digest("hex"), test.sha256)
  }
  console.log({ cases: tests.length, pages })
} finally {
  await runtime.dispose()
}
