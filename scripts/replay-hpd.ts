import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createLocalWorker } from "./local-worker.ts"
import { initializeInspections } from "./inspection-import.ts"
import { importNycAddresses } from "./address-import.ts"
import { importHpdHistory } from "./hpd-import.ts"
import { hpdPeriod } from "./hpd-sources.ts"
import type { HpdEvent } from "../apps/api/src/hpd-events.ts"

assert(process.env.NYC_HPD_DIR && process.env.NYC_ADDRESS_DIR)
const runtime = createLocalWorker()
try {
  await initializeInspections(runtime)
  const snapshotId = await importHpdHistory(runtime, process.env.NYC_HPD_DIR)
  const addressVersion = await importNycAddresses(runtime, process.env.NYC_ADDRESS_DIR)
  console.log({ snapshotId, addressVersion })
  for (const test of [
    {
      address: "2860 Grand Concourse, Bronx",
      building: "81886",
      count: 156,
      digest: "8dff69c91620014731b1e2af3f29864e489f12e4d238cce4923d49623708c2da",
    },
    {
      address: "30-70 34th Street, Queens",
      building: "421713",
      count: 5015,
      digest: "06dad05851964737411e2c684b3d22e2e8cfd1cdeb0861b6fa7a92d5190a334b",
    },
  ]) {
    let request: object = {
      city: "us-ny-nyc",
      capability: "housing_conditions",
      area: { origin: { address: test.address } },
      period: hpdPeriod,
    }
    const ids: string[] = []
    do {
      const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
        method: "POST",
        body: JSON.stringify(request),
      })
      assert.equal(response.status, 200)
      const result = (await response.json()) as {
        query: { snapshotId: string }
        resolution: { hpdBuildingId: string }
        total: number
        summary: object
        evidence: HpdEvent[]
        nextCursor: string | null
      }
      assert.equal(result.query.snapshotId, snapshotId)
      assert.equal(result.resolution.hpdBuildingId, test.building)
      assert.equal(result.total, test.count)
      if (test.building === "81886")
        assert.deepEqual(result.summary, {
          complaints: 28,
          problems: 81,
          flaggedDuplicates: 2,
          reportedProblems: { heat: 0, hotWater: 1, mold: 5, pests: 12 },
          violations: 75,
          openViolations: 56,
        })
      if (!ids.length) console.log(test.address, result.summary)
      assert.equal(result.evidence.length, Math.min(test.count - ids.length, 250))
      ids.push(...result.evidence.map((e) => `${e.kind}:${e.sourceId}`))
      assert.equal(Boolean(result.nextCursor), ids.length < test.count)
      request = { ...result.query, cursor: result.nextCursor }
    } while (ids.length < test.count)
    assert.equal(createHash("sha256").update(ids.sort().join("\n")).digest("hex"), test.digest)
  }
} finally {
  await runtime.dispose()
}
