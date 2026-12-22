import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import { createLocalWorker } from "../scripts/local-worker"
import {
  importCityInspections,
  initializeInspections,
  inspectionSlices,
  publishInspections,
} from "../scripts/inspection-import"

const runtime = createLocalWorker()
const directory = mkdtempSync(join(tmpdir(), "inspection-results-"))
beforeAll(() => initializeInspections(runtime))
afterAll(async () => {
  rmSync(directory, { recursive: true })
  await runtime.dispose()
})

const period = { fromInclusive: "2021-12-01", toExclusive: "2026-12-01" }
async function investigate(options: object) {
  const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
    method: "POST",
    body: JSON.stringify({
      city: "us-ny-nyc",
      capability: "rodent_inspections",
      area: { origin: { latitude: 40.7, longitude: -74 }, radiusMeters: 100 },
      period,
      ...options,
    }),
  })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    summary?: { byResult: Record<string, number> }
    total: number
    warnings: string[]
    evidence: { result?: string }[]
    nextCursor: string | null
  }
}

function downloadFixture(result = "Bait applied") {
  const receipts = inspectionSlices().map(({ file, fields, fromInclusive }, i) => {
    const row = (id: string, label: string, latitude = 40.7) =>
      `${i}-${id},${latitude},-74,${fromInclusive}T08:30:00,${label}`
    const rows = [row("visit", result), row("outside", "Monitoring visit", 40.8)]
    if (!i) rows.push(...Array.from({ length: 250 }, (_, j) => row(String(j), "Passed")))
    else rows.push(row("failed", "Failed for Rat Activity and Other Reason"))
    const csv = [fields, ...rows].join("\n")
    writeFileSync(join(directory, file), csv)
    return {
      file,
      rows: rows.length,
      sha256: createHash("sha256").update(csv).digest("hex"),
      retrievedAt: "2026-12-10T00:00:00Z",
    }
  })
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(receipts))
  return receipts
}

it("counts exact DOHMH results across all pages and preserves pinned v1 responses", async () => {
  const legacy = await publishInspections(
    runtime,
    [
      {
        ...period,
        name: "legacy.csv",
        csv: Buffer.from(
          ":id,latitude,longitude,inspection_date\nold,40.7,-74,2023-01-01T00:00:00",
        ),
      },
    ],
    1,
  )
  downloadFixture()
  const snapshotId = await importCityInspections(runtime, directory)
  const first = await investigate({ snapshotId })
  expect(first.total).toBe(259)
  expect(first.evidence[0]?.result).toBe("Bait applied")
  expect(first.summary?.byResult).toEqual({
    "Bait applied": 5,
    "Cleanup done": 0,
    "Failed for Other Reason": 0,
    "Failed for Rat Activity": 0,
    "Failed for Rat Activity and Other Reason": 4,
    "Monitoring visit": 0,
    Passed: 250,
    "Stoppage done": 0,
  })
  expect(first.warnings.join(" ")).toContain("do not establish a current infestation")
  const second = await investigate({ snapshotId, cursor: first.nextCursor })
  expect(second.summary).toEqual(first.summary)
  expect(second.evidence).toHaveLength(9)
  const empty = await investigate({
    snapshotId,
    period: { ...period, fromInclusive: "2026-01-01" },
  })
  expect(Object.values(empty.summary!.byResult)).toEqual(Array(8).fill(0))
  const old = await investigate({ snapshotId: legacy })
  expect(old).not.toHaveProperty("summary")
  expect(old.evidence[0]).not.toHaveProperty("result")
})

it("rejects changed bytes, per-slice count drift and unrecognized outcomes", async () => {
  const receipts = downloadFixture()
  writeFileSync(join(directory, receipts[0]!.file), "changed")
  expect(() => importCityInspections(runtime, directory)).toThrow("extract changed")
  const counts = downloadFixture()
  counts[0]!.rows--
  counts[1]!.rows++
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(counts))
  await expect(importCityInspections(runtime, directory)).rejects.toThrow("slice count mismatch")
  for (const result of ["", "Infested", "__proto__"]) {
    downloadFixture(result)
    await expect(importCityInspections(runtime, directory)).rejects.toThrow("result invalid")
  }
})
