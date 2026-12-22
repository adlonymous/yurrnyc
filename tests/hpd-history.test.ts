import { createHash } from "node:crypto"
import { summarizeHousing } from "../apps/api/src/hpd-events"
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
function fixture(status: string) {
  const files = hpdSlices().map((slice, i) => {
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
        : [`${i},11,1000001,${date},C,510,${status},TEST,${date}`]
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
