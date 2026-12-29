import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, expect, it } from "vitest"
import { handleProperties, type PropertyResult } from "../apps/api/src/properties"
import { publishAddresses } from "../scripts/address-import"
import { propertyOrganization, propertySlices } from "../scripts/download-properties"
import { createLocalWorker } from "../scripts/local-worker"
import { importProperties } from "../scripts/property-import"

const runtime = createLocalWorker()
const directory = mkdtempSync(join(tmpdir(), "yurr-properties-"))
const updatedAt = "2026-11-23T00:00:00Z"
const origin = { address: "1 Main Street, Manhattan" }
async function request(body: unknown) {
  const db = await runtime.getD1Database("INSPECTIONS")
  return handleProperties(
    new Request("http://localhost/v1/properties", { method: "POST", body: JSON.stringify(body) }),
    db,
  )
}
function fixture(year: string, agent = "TEST MANAGEMENT LLC") {
  const files = propertySlices.map(({ file, dataset }, index) => {
    const rows =
      dataset === "64uk-42ks"
        ? [
            [
              `${index + 1}000017503.00000000`,
              year,
              "0",
              "2",
              "2",
              "D1",
              "X",
              "26v3",
              "TEST LOT LLC",
            ],
          ]
        : dataset === "tesw-yqqr"
          ? [
              [
                "10",
                "100",
                "1000001",
                "1",
                "1",
                "1",
                "2025-01-01T00:00:00.000",
                "2025-09-01T00:00:00.000",
              ],
              ["20", "200", "1000002", "1", "1", "3", "", ""],
              ["30", "300", "1000003", "1", "1", "1", "", ""],
              ["30", "400", "", "1", "1", "1", "", ""],
            ]
          : [
              ["10", "Agent", agent],
              ["10", "CorporateOwner", "TEST OWNER INC"],
              ["20", "Agent", "OTHER LLC"],
              ["30", "Agent", "SHARED LLC"],
            ]
    const bytes = rows.map((r) => JSON.stringify(r)).join("\n") + "\n"
    writeFileSync(join(directory, file), bytes)
    return {
      file,
      dataset,
      rows: rows.length,
      sourceRows: rows.length,
      updatedAt,
      retrievedAt: updatedAt,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    }
  })
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(files))
}
async function addresses(firstBin: string) {
  return publishAddresses(
    runtime,
    Buffer.from(
      [
        "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom",
        ...[firstBin, "1000002", "1000003"].map(
          (bin, i) => `${i + 1},1,${i + 1},,MAIN ST,10001,${bin},POINT (-74 40.7)`,
        ),
      ].join("\n"),
    ),
    Buffer.from(
      [
        "bin,doitt_id,base_bbl,mappluto_bbl",
        "1000001,1,1000010001,1000017503",
        "1000002,2,1000010001,1000017503",
        "1000003,3,1000010001,1000017503",
        "1000003,4,1000010001,1000010002",
      ].join("\n"),
    ),
    updatedAt,
    { points: 3, footprints: 4 },
  )
}
let addressVersion: string
let snapshotId: string
beforeAll(async () => {
  const db = await runtime.getD1Database("INSPECTIONS")
  for (const name of ["0002_nyc_addresses", "0006_properties"])
    await db.exec(readFileSync(`apps/api/migrations/${name}.sql`, "utf8"))
  addressVersion = await addresses("1000001")
  expect((await request({ origin })).status).toBe(503)
  fixture("1929")
  snapshotId = await importProperties(runtime, directory)
})
afterAll(async () => {
  await runtime.dispose()
  rmSync(directory, { recursive: true, force: true })
})
it("uses exact physical and MapPLUTO links and replays both releases after updates", async () => {
  fixture("1929")
  expect(await importProperties(runtime, directory)).toBe(snapshotId)
  const result = (await (await request({ origin })).json()) as PropertyResult
  expect(result).toMatchObject({
    query: { snapshotId, origin: { addressVersion, addressPointId: "1" } },
    bbl: "1000017503",
    lot: {
      yearBuilt: 1929,
      approximateAgeYears: 97,
      residentialUnits: 0,
      buildings: 2,
      ownerOrganization: "TEST LOT LLC",
    },
    registration: {
      bbl: "1000010001",
      agents: ["TEST MANAGEMENT LLC"],
      corporateOwners: ["TEST OWNER INC"],
      ends: "2025-09-01",
    },
  })
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  expect((await bucket.list({ prefix: `properties/${snapshotId}/` })).objects).toHaveLength(8)
  fixture("0")
  await importProperties(runtime, directory)
  await addresses("1000002")
  expect(await (await request({ origin })).json()).toMatchObject({
    lot: { yearBuilt: null, approximateAgeYears: null },
    registration: null,
    resolution: { bin: "1000002" },
  })
  expect(await (await request(result.query)).json()).toEqual(result)
})
it("withholds conflicting or ambiguous links and rejects stale or malformed pins", async () => {
  const result = await (await request({ origin: { address: "3 Main Street, Manhattan" } })).json()
  expect(result).toMatchObject({
    lot: null,
    registration: null,
    lotIssue: expect.stringContaining("multiple"),
    registrationIssue: expect.stringContaining("multiple"),
  })
  expect(JSON.stringify(result)).not.toContain("SHARED LLC")
  expect((await request({ origin, snapshotId: "x" })).status).toBe(400)
  expect((await request({ origin, snapshotId: "e".repeat(64) })).status).toBe(404)
  expect(
    (await request({ origin: { ...origin, addressVersion, addressPointId: "2" } })).status,
  ).toBe(404)
})
it("rejects personal fields and tampered extracts before publication", async () => {
  for (const unsafe of [
    "EXAMPLE PERSON",
    "ATTN EXAMPLE LLC",
    "EXAMPLE@example.org LLC",
    "212-555-0100 LLC",
  ])
    expect(propertyOrganization(unsafe)).toBe("")
  const db = await runtime.getD1Database("INSPECTIONS")
  const before = await db.prepare("SELECT count(*) AS n FROM property_releases").first("n")
  fixture("1901", "EXAMPLE PERSON")
  await expect(importProperties(runtime, directory)).rejects.toThrow("Invalid property row")
  writeFileSync(join(directory, "pluto-1.jsonl"), "")
  await expect(importProperties(runtime, directory)).rejects.toThrow("Property manifest mismatch")
  expect(await db.prepare("SELECT count(*) AS n FROM property_releases").first("n")).toBe(before)
})
