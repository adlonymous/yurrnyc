import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import { createLocalWorker } from "./local-worker.ts"
import { initializeInspections } from "./inspection-import.ts"
import { importNycAddresses } from "./address-import.ts"
import { importHpdHistory } from "./hpd-import.ts"
import { hpdPeriod, hpdSlices } from "./hpd-sources.ts"
import { housingTrends, type HpdEvent } from "../apps/api/src/hpd-events.ts"

assert(process.env.NYC_HPD_DIR && process.env.NYC_ADDRESS_DIR)
const runtime = createLocalWorker()
try {
  await initializeInspections(runtime)
  const snapshotId = await importHpdHistory(runtime, process.env.NYC_HPD_DIR)
  const manifest = JSON.parse(readFileSync(join(process.env.NYC_HPD_DIR, "manifest.json"), "utf8"))
  const years = (manifest.length - 1) / 8
  const slices = hpdSlices(years)
  const period = { ...hpdPeriod, fromInclusive: slices[1]!.start }
  const addressVersion = await importNycAddresses(runtime, process.env.NYC_ADDRESS_DIR)
  console.log({ snapshotId, addressVersion })
  const tests: { address: string; building: string; count?: number; digest?: string }[] = [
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
  ]
  if (years > 1) tests.push({ address: "5 Spring Street, Manhattan", building: "27768" })
  // Independently compare each page with the downloaded agency rows, including status fields.
  const expected = new Map(tests.map((test) => [test.building, new Map<string, string[]>()]))
  if (years > 1) {
    const bins = new Map<string, string>()
    for (const slice of slices) {
      const rows: string[][] = parse(readFileSync(join(process.env.NYC_HPD_DIR, slice.file)), {
        from_line: 2,
      })
      for (const row of rows) {
        const problem = slice.date === "received_date"
        const building = row[!slice.date ? 0 : problem ? 2 : 1]!
        const match = expected.get(building)
        if (!match) continue
        if (!slice.date) {
          bins.set(building, row[1]!)
          continue
        }
        const bin = row[problem ? 3 : 2]
        if (!bin || bin === bins.get(building))
          match.set(`${problem ? "problem" : "violation"}:${row[0]}`, row)
      }
    }
  }
  for (const test of tests) {
    const source = expected.get(test.building)!
    const count = years === 1 ? test.count! : source.size
    assert(count > 0)
    let request: object = {
      city: "us-ny-nyc",
      capability: "housing_conditions",
      area: { origin: { address: test.address } },
      period,
      snapshotId,
    }
    const ids: string[] = []
    const evidence: HpdEvent[] = []
    let trends: ReturnType<typeof housingTrends> | undefined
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
        trends: ReturnType<typeof housingTrends>
        evidence: HpdEvent[]
        nextCursor: string | null
      }
      assert.equal(result.query.snapshotId, snapshotId)
      assert.equal(result.resolution.hpdBuildingId, test.building)
      assert.equal(result.total, count)
      if (years === 1 && test.building === "81886")
        assert.deepEqual(result.summary, {
          complaints: 28,
          problems: 81,
          flaggedDuplicates: 2,
          reportedProblems: { heat: 0, hotWater: 1, mold: 5, pests: 12 },
          violations: 75,
          openViolations: 56,
        })
      if (!ids.length) console.log(test.address, result.summary)
      assert.equal(result.evidence.length, Math.min(count - ids.length, 250))
      if (years > 1) {
        trends ??= result.trends
        assert.deepEqual(result.trends, trends)
        for (const e of result.evidence) {
          const key = `${e.kind}:${e.sourceId}`
          const row = source.get(key)
          assert(row)
          source.delete(key)
          assert.deepEqual(
            row.slice(e.kind === "problem" ? 3 : 2),
            e.kind === "problem"
              ? [
                  e.bin,
                  e.date,
                  e.major,
                  e.minor,
                  e.code,
                  e.duplicate ? "Y" : "N",
                  e.problemStatus,
                  e.complaintStatus,
                  ...("problemStatusDate" in e
                    ? [e.problemStatusDate ?? "", e.outcome?.description ?? ""]
                    : []),
                ]
              : [
                  e.bin,
                  e.date,
                  e.violationClass,
                  e.orderNumber,
                  e.violationStatus,
                  e.currentStatus,
                  e.statusDate,
                  e.originalCorrectByDate ?? "",
                  e.newCorrectByDate ?? "",
                  e.originalCertifyByDate ?? "",
                  e.newCertifyByDate ?? "",
                  e.certifiedDate ?? "",
                ],
          )
          if (e.kind === "problem") assert.equal(e.complaintId, row[1])
          evidence.push(e)
        }
      }
      ids.push(...result.evidence.map((e) => `${e.kind}:${e.sourceId}`))
      assert.equal(Boolean(result.nextCursor), ids.length < count)
      request = { ...result.query, cursor: result.nextCursor }
    } while (ids.length < count)
    const digest = createHash("sha256").update(ids.sort().join("\n")).digest("hex")
    if (years === 1) assert.equal(digest, test.digest)
    else {
      assert.equal(source.size, 0)
      assert.deepEqual(trends, housingTrends(evidence, period))
      assert.equal(trends?.winters.length, years)
      console.log(JSON.stringify({ count, digest, trends }))
    }
  }
} finally {
  await runtime.dispose()
}
