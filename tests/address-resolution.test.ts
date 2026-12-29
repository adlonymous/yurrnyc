import { it, expect, afterAll, beforeAll } from "vitest"
import { createLocalWorker } from "../scripts/local-worker"
import { initializeInspections, publishInspections } from "../scripts/inspection-import"
import { publishAddresses } from "../scripts/address-import"
import { parseNycAddress } from "../apps/api/src/nyc-address"

const runtime = createLocalWorker()
const period = { fromInclusive: "2025-01-01", toExclusive: "2026-01-01" }
beforeAll(async () => {
  await initializeInspections(runtime)
  await publishInspections(
    runtime,
    [
      {
        name: "events.csv",
        ...period,
        csv: Buffer.from(":id,latitude,longitude,inspection_date\na,40.7,-74,2025-03-01T12:00:00"),
      },
    ],
    1,
  )
})
afterAll(() => runtime.dispose())
const load = (latitude: number) =>
  publishAddresses(
    runtime,
    Buffer.from(
      [
        "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom",
        "1,5,4,A,GARDEN ST,10314,5110999,POINT (-74 40.8)",
        `2,5,4,B,GARDEN ST,10314,5110998,POINT (-74 ${latitude})`,
        "3,5,4,,GARDEN ST,10314,5110999,POINT (-74 40.8)",
        "4,4,5-35,,54 AVE,11101,4000006,POINT (-73.95 40.74)",
        "5,2,772,,METCALF AVE,10473,2092694,POINT (-73.86 40.82)",
        "6,2,772,A,METCALF AVE,10473,2092694,POINT (-73.861 40.82)",
        "7,1,270,,E 2 ST,10009,1000000,POINT (-73.98 40.72)",
      ].join("\n"),
    ),
    Buffer.from(
      [
        "bin,doitt_id,base_bbl,mappluto_bbl",
        "5110999,99,5000100001,5000107501",
        "5110998,98,5000100001,5000107502",
      ].join("\n"),
    ),
    "2026-12-21T00:00:00Z",
    { points: 7, footprints: 2 },
  )
const ask = (origin: unknown) =>
  runtime.dispatchFetch("http://localhost/v1/investigations", {
    method: "POST",
    body: JSON.stringify({
      city: "us-ny-nyc",
      capability: "rodent_inspections",
      area: { origin, radiusMeters: 100 },
      period,
    }),
  })
it("preserves fractions and distinguishes Queens hyphens", () => {
  expect(parseNycAddress("820 1/2 Bolton Avenue, Bronx")?.suffix).toBe("1/2")
  expect(parseNycAddress("5-35 54th Avenue, Queens")?.key).not.toBe(
    parseNycAddress("535 54 Ave, Queens")?.key,
  )
})
it.each([
  ["350 Fifth Avenue, New York, NY 10118", "350 5th Ave, Manhattan 10118"],
  ["691 FDR Drive Apt 3, New York, NY 10001", "691 FDR Drive, Manhattan 10001"],
  ["30-70 34th Street #4, Astoria, NY 11103", "30-70 34 St, Queens 11103"],
  ["2860 Grand Concourse Bronx 10458", "2860 Grand Conc, Bronx 10458"],
  ["691 FDR Drive, Manhattan", "691 Franklin D Roosevelt Dr, Manhattan"],
  ["1400 East New York Avenue, Brooklyn", "1400 E New York Ave, Brooklyn"],
  ["456 Beach 40th Street, Queens", "456 BCH 40 ST, Queens"],
  ["555 McClean Avenue, Staten Island", "555 MC CLEAN AVE, Staten Island"],
])("recognizes the verified alias %s", (address, expected) => {
  expect(parseNycAddress(address)?.key).toBeTruthy()
  expect(parseNycAddress(address)).toEqual(parseNycAddress(expected))
})
it("requires selection, preserves both parcel references and replays the selected entrance", async () => {
  const address = "4 Garden Street, Staten Island"
  expect((await ask({ address })).status).toBe(503)
  const addressVersion = await load(40.7)
  const suggestions = async (search: string) =>
    (await runtime.dispatchFetch(`http://localhost/v1/addresses?${search}`)).json()
  expect(await suggestions("q=5-35+54th+Av")).toMatchObject({
    addressVersion,
    candidates: [{ addressPointId: "4", bin: "4000006" }],
  })
  expect(await suggestions("q=4B+Gard")).toMatchObject({ candidates: [{ addressPointId: "2" }] })
  for (const q of [
    "772",
    "77",
    "Metcalf",
    "772 Metcalf Aven",
    "Metcalf Ave, Br",
    "772 Metclaf",
    "Metclf",
    "772 Metcalf Av, Bronx 10473",
  ]) {
    expect(await suggestions(`q=${encodeURIComponent(q)}`), q).toMatchObject({
      addressVersion,
      candidates: expect.arrayContaining([expect.objectContaining({ addressPointId: "5" })]),
    })
  }
  for (const q of ["Metcalf, Queens", "772 Metclaf, Bronx 10472", "773 Metcalf", "5-35 55th Ave"]) {
    expect(await suggestions(`q=${encodeURIComponent(q)}`), q).toMatchObject({ candidates: [] })
  }
  expect(await suggestions("bin=5110999")).toMatchObject({
    candidates: [{ addressPointId: "1" }, { addressPointId: "3" }],
  })
  expect(await suggestions("q=270+East+2nd")).toMatchObject({ candidates: [] })
  const conflict = await ask({ address })
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toMatchObject({
    addressVersion,
    candidates: [{ addressPointId: "1" }, { addressPointId: "2" }, { addressPointId: "3" }],
  })
  const selected = await ask({ address, addressVersion, addressPointId: "2" })
  const page = (await selected.json()) as { query: { area: { origin: unknown } } }
  expect(page).toMatchObject({
    total: 1,
    resolution: {
      bin: "5110998",
      footprints: [{ footprintId: "98", baseBbl: "5000100001", mapPlutoBbl: "5000107502" }],
    },
  })
  const explicit = { address: "4B Garden St Apt 6, Staten Island, NY 10314" }
  expect(await (await ask(explicit)).json()).toEqual(page)
  expect(JSON.stringify(page).toUpperCase()).not.toContain("APT 6")
  expect(await (await ask({ address: "772 Metcalf Avenue, Bronx" })).json()).toMatchObject({
    resolution: { addressPointId: "5" },
  })
  expect((await ask({ address: "270 East 2nd Street, Manhattan" })).status).toBe(422)
  expect((await ask({ address: "9999999 Imaginary Place, Brooklyn" })).status).toBe(404)
  expect((await ask({ address: "4B Garden St, Staten Island, NY 10001" })).status).toBe(404)
  expect((await ask({ address: "4B Garden St" })).status).toBe(400)
  expect(
    (await ask({ address: "4B Garden St, Staten Island", latitude: 40.7, longitude: -74 })).status,
  ).toBe(400)
  expect(await (await ask({ address: "5-35 54th Avenue, Queens" })).json()).toMatchObject({
    resolution: { bin: "4000006", footprints: [] },
  })
  await load(40.8)
  expect(await (await ask(explicit)).json()).toMatchObject({ total: 0 })
  expect(await (await ask(page.query.area.origin)).json()).toEqual(page)
})
