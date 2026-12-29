import { createHash } from "node:crypto"
import {
  housingTrends,
  summarizeHousing,
  violationSeverity,
  type HpdEvent,
} from "../apps/api/src/hpd-events"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import { createLocalWorker } from "../scripts/local-worker"
import { initializeInspections } from "../scripts/inspection-import"
import { publishAddresses } from "../scripts/address-import"
import { importHpdHistory } from "../scripts/hpd-import"
import { hpdPeriod, hpdSlices } from "../scripts/hpd-sources"

const runtime = createLocalWorker()
it("counts hot water reports filed as plumbing", () => {
  const result = summarizeHousing(
    ["NO HOT WATER", "SCALDING HOT WATER"].map((code) => ({
      kind: "problem",
      date: "2026-05-12",
      sourceId: code,
      bin: "1000001",
      complaintId: "a",
      major: "PLUMBING",
      minor: "WATER SUPPLY",
      code,
      duplicate: false,
      problemStatus: "CLOSE",
      complaintStatus: "CLOSE",
    })),
  )
  expect(result.reportedProblems).toMatchObject({ heat: 0, hotWater: 2 })
})
const dir = mkdtempSync(join(tmpdir(), "yurr-hpd-"))
const input = {
  city: "us-ny-nyc",
  capability: "housing_conditions",
  area: { origin: { address: "1 Main Street, Manhattan" } },
  period: hpdPeriod,
}
const request = (body: unknown) =>
  runtime.dispatchFetch("http://localhost/v1/investigations", {
    method: "POST",
    body: JSON.stringify(body),
  })
function fixture(status: string, years = 1, violationsPerSlice = 1, description?: string) {
  const files = hpdSlices(years, description !== undefined).map((slice, i) => {
    const date = `${slice.start}T00:00:00.000`
    const records = !slice.date
      ? ["11,1000001,Active", "22,1000002,Active", "33,1000002,Inactive"]
      : slice.date === "received_date"
        ? [
            `${i}1,${i},11,1000001,${date},HEAT/HOT WATER,ENTIRE BUILDING,NO HEAT AND NO HOT WATER,N,OPEN,OPEN`,
            `${i}2,${i},11,1000001,${date},UNSANITARY CONDITION,MOLD,N/A,Y,CLOSE,OPEN`,
            `${i}3,${i},11,1000002,${date},UNSANITARY CONDITION,PESTS,MICE,N,OPEN,OPEN`,
            `${i}4,${i},11,,${date},UNSANITARY CONDITION,PESTS,MICE,N,OPEN,OPEN`,
            `${i}5,${i},99,1000001,${date},UNSANITARY CONDITION,MOLD,N/A,N,OPEN,OPEN`,
          ]
        : Array.from(
            { length: violationsPerSlice },
            (_, j) =>
              `${i * violationsPerSlice + j},11,1000001,${date},C,510,${status},TEST,${date}${years === 1 ? "" : `,${date},,${date},,${status === "Close" ? date : ""}`}`,
          )
    if (description !== undefined && slice.date === "received_date")
      records.forEach(
        (row, index) => (records[index] = row + (index === 1 ? `,${date},"${description}"` : `,,`)),
      )
    const csv = [slice.fields, ...records].join("\n")
    writeFileSync(join(dir, slice.file), csv)
    return {
      file: slice.file,
      sha256: createHash("sha256").update(csv).digest("hex"),
      rows: records.length,
      retrievedAt: "2026-12-21T00:00:00Z",
    }
  })
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(files))
}
beforeAll(async () => {
  await initializeInspections(runtime)
  await publishAddresses(
    runtime,
    Buffer.from(
      [
        "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom",
        ...[1, 2, 3].map((n) => `${n},1,${n},,MAIN ST,10001,100000${n},POINT (-74 40.7)`),
      ].join("\n"),
    ),
    Buffer.from(
      [
        "bin,doitt_id,base_bbl,mappluto_bbl",
        ...[1, 2, 3].map((n) => `100000${n},${n},1000010001,1000010001`),
      ].join("\n"),
    ),
    "2026-12-21T00:00:00Z",
    { points: 3, footprints: 3 },
  )
  fixture("Open")
  await importHpdHistory(runtime, dir)
})
afterAll(async () => {
  await runtime.dispose()
  rmSync(dir, { recursive: true, force: true })
})

it("counts complaints separately, excludes conflicting links and pins status changes", async () => {
  const first = await request(input)
  expect(first.status).toBe(200)
  const result = (await first.json()) as {
    query: typeof input
    summary: { openViolations: number }
  }
  expect(result).toMatchObject({
    total: 16,
    resolution: { hpdBuildingId: "11", excludedBinConflictsInSnapshot: 4 },
    snapshot: { stats: { unlinked: 4, conflicting: 4 } },
    summary: {
      complaints: 4,
      problems: 12,
      flaggedDuplicates: 4,
      violations: 4,
      openViolations: 4,
      reportedProblems: { heat: 4, hotWater: 4, mold: 0, pests: 4 },
    },
  })
  fixture("Unknown")
  await expect(importHpdHistory(runtime, dir)).rejects.toThrow("violation status")
  expect(await (await request(input)).json()).toEqual(result)
  fixture("Close")
  await importHpdHistory(runtime, dir)
  expect(await (await request(input)).json()).toMatchObject({ summary: { openViolations: 0 } })
  expect(await (await request(result.query)).json()).toEqual(result)
})
it.each([2, 3])("refuses ambiguous or absent HPD links on the same parcel: %i", async (n) => {
  const response = await request({
    ...input,
    area: { origin: { address: `${n} Main St, Manhattan` } },
  })
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({ error: "HPD building link unresolved" })
})
it("uses half-open NYC dates and rejects radius or out-of-coverage requests", async () => {
  expect(
    await (await request({ ...input, period: { ...hpdPeriod, toExclusive: "2026-03-01" } })).json(),
  ).toMatchObject({ total: 4 })
  expect((await request({ ...input, area: { ...input.area, radiusMeters: 100 } })).status).toBe(400)
  expect(
    (await request({ ...input, period: { ...hpdPeriod, fromInclusive: "2024-12-01" } })).status,
  ).toBe(422)
})

it("compares only full winters and counts two winters even with a gap", () => {
  const problem = (date: string, duplicate = false): HpdEvent => ({
    date,
    sourceId: date,
    bin: "1000001",
    kind: "problem",
    major: "HEAT/HOT WATER",
    minor: "ENTIRE BUILDING",
    code: "NO HEAT",
    complaintId: date,
    problemStatus: "CLOSE",
    complaintStatus: "CLOSE",
    duplicate,
  })
  const events = [
    problem("2023-12-01"),
    problem("2024-02-29"),
    problem("2024-12-01", true),
    problem("2025-03-01"),
    problem("2026-01-01"),
  ]
  const period = { fromInclusive: "2023-12-01", toExclusive: "2026-03-01" }
  const trends = housingTrends(events, period)
  expect(trends.winters.map((w) => w.reportedProblems.heat)).toEqual([2, 0, 1])
  expect(trends.recurring).toEqual(["heat"])
  expect(housingTrends(events, { ...period, fromInclusive: "2023-12-02" }).recurring).toEqual([])
  expect(housingTrends(events, { ...period, toExclusive: "2026-02-28" }).recurring).toEqual([])
  expect(["A", "B", "C", "I"].map(violationSeverity)).toEqual([
    "non-hazardous",
    "hazardous",
    "immediately hazardous",
    "severity unspecified",
  ])
})

it("preserves old replay while pinning multi-year status, class and certification", async () => {
  const legacy = (await (await request(input)).json()) as { query: object }
  expect(legacy).not.toHaveProperty("trends")
  expect(hpdSlices()).toHaveLength(9)
  expect(hpdSlices(5)).toHaveLength(41)
  expect(() => hpdSlices(2)).toThrow()
  fixture("Open", 3)
  const snapshotId = await importHpdHistory(runtime, dir)
  const query = { ...input, period: { fromInclusive: "2023-12-01", toExclusive: "2026-12-01" } }
  const first = (await (await request(query)).json()) as { query: object; evidence: HpdEvent[] }
  expect(first).toMatchObject({
    query: { snapshotId },
    snapshot: {
      transformVersion: 3,
      fromInclusive: "2023-12-01",
      stats: { conflicting: 12, unlinked: 12 },
    },
    total: 48,
    trends: {
      recurring: ["heat", "hotWater", "pests"],
      winters: [2023, 2024, 2025].map((year) => ({
        fromInclusive: `${year}-12-01`,
        reportedProblems: { heat: 1, hotWater: 1, pests: 1, mold: 0 },
      })),
      violationClasses: [
        {
          violationClass: "C",
          severity: "immediately hazardous",
          total: 12,
          open: 12,
          certified: 0,
        },
      ],
    },
  })
  expect(first.evidence.find((e) => e.kind === "violation")).toMatchObject({
    originalCorrectByDate: "2026-09-01T00:00:00.000",
    severity: "immediately hazardous",
    newCorrectByDate: null,
    certifiedDate: null,
    currentStatus: "TEST",
  })
  fixture("Close", 3)
  await importHpdHistory(runtime, dir)
  expect(await (await request(query)).json()).toMatchObject({
    trends: { violationClasses: [{ open: 0, certified: 12 }] },
  })
  expect(await (await request(first.query)).json()).toEqual(first)
  expect(await (await request(legacy.query)).json()).toEqual(legacy)
})

it("keeps winter counts and pinned correction evidence across page boundaries", async () => {
  fixture("Open", 3, 24)
  const snapshotId = await importHpdHistory(runtime, dir)
  const query = {
    ...input,
    snapshotId,
    period: { fromInclusive: "2023-12-01", toExclusive: "2026-12-01" },
  }
  const first = (await (await request(query)).json()) as {
    query: typeof query
    nextCursor: string
    trends: ReturnType<typeof housingTrends>
    evidence: HpdEvent[]
  }
  expect(first.evidence).toHaveLength(250)
  expect(first.trends.violationClasses).toMatchObject([{ total: 288, open: 288, certified: 0 }])
  expect(first.trends.winters[0]?.reportedProblems.heat).toBe(1)
  fixture("Close", 3, 24)
  await importHpdHistory(runtime, dir)
  const page = { ...first.query, cursor: first.nextCursor }
  const second = (await (await request(page)).json()) as typeof first
  expect(second.trends).toEqual(first.trends)
  expect(second.evidence).toHaveLength(74)
  expect(second.evidence.find((e) => e.kind === "violation")).toMatchObject({
    violationStatus: "Open",
    certifiedDate: null,
  })
  expect(second.nextCursor).toBeNull()
  expect((await request({ ...page, period: hpdPeriod })).status).toBe(400)
})

it("pins reviewed HPD wording and leaves absent outcomes unknown", async () => {
  const legacy = (await (await request(input)).json()) as { query: object }
  fixture("Open", 3, 1, "unknown text")
  await expect(importHpdHistory(runtime, dir)).rejects.toThrow("Unreviewed HPD status")
  const description =
    "HPD conducted an inspection of this complaint. The conditions observed by the inspector did not violate the housing laws enforced by HPD. The complaint has been closed."
  fixture("Open", 3, 1, description)
  const snapshotId = await importHpdHistory(runtime, dir)
  const result = (await (await request({ ...input, snapshotId })).json()) as {
    evidence: HpdEvent[]
  }
  expect(result).toMatchObject({ snapshot: { transformVersion: 4 } })
  const problems = result.evidence.filter((e) => e.kind === "problem")
  expect(problems.find((e) => e.duplicate)).toMatchObject({
    problemStatusDate: expect.stringMatching(/^2026-/),
    outcome: { description, label: "Inspected · No violation found" },
  })
  expect(problems.find((e) => !e.duplicate)).toMatchObject({
    problemStatusDate: null,
    outcome: null,
  })
  expect(await (await request(legacy.query)).json()).toEqual(legacy)
})
