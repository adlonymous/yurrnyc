import { expect, test } from "@playwright/test"

// Regression baseline from the December 2026 import. Counts describe the source releases.
const origin = {
  address: "1911 ALBEMARLE RD, BROOKLYN",
  addressPointId: "3317451",
  addressVersion: "283b3582b15cb4f98f1091a35cd328586d3f26c248603cd0612417173cf5bd9f",
}
const period = { fromInclusive: "2025-12-01", toExclusive: "2026-12-01" }
const layers = {
  transit: ["d4e0003c3b6831ac5eeae2f46c2cea25718b8b0f656a4f62db3b379d98c6665e", 0, 0, 3],
  recreation: ["63ce54d5c12d0a71762e8985bdedea3153869730e784d520a0935f1abe7dfe55", 0, 0, 0],
  amenities: ["3329f47c2244c28544c6653c1d7919ff335044cd3451ddca3b0744cfcec549dd", 0, 0, 34],
  parking: ["6f630370bde1adea5154a8c28a83bb8bbc07f298480f8b09972f3f88402cf085", 27, 164, 998],
  incidents: ["70df951d55780b848d11b33ab7d096db81589de5e746789fcb635c578e2fa3a8", 80, 464, 1544],
  construction: ["4935f534b409d3b2d35fa38d146a1796ae52f86bb520dc618d0d9e888e6aa80b", 20, 126, 273],
  roadwork: ["d51cd3ef939e5d64056ca6db62c16168544a60705701f535330250d438f13493", 8, 114, 674],
} as const

test("1911 Albemarle Rd Brooklyn: building and neighborhood benchmark", async ({ request }) => {
  test.skip(!process.env.CITYWIDE, "Requires the full local NYC releases")
  const matches = await request.get("/v1/addresses", {
    params: { q: "1911 Albemarle Rd Brooklyn" },
  })
  expect((await matches.json()).candidates).toEqual([
    expect.objectContaining({
      address: origin.address,
      bin: "3117134",
      addressPointId: origin.addressPointId,
    }),
  ])
  async function post(path: string, data: object) {
    const response = await request.post(`/v1/${path}`, { data, failOnStatusCode: true })
    return response.json()
  }
  const property = await post("properties", {
    origin,
    snapshotId: "425eff95acceba574ebd31fa3cc9a0716480970e7a0ea1e8085324b18673e9fb",
  })
  expect(property.lot).toMatchObject({ yearBuilt: 1927, residentialUnits: 84, buildings: 1 })
  expect(property.registration).toMatchObject({
    bbl: "3051000080",
    corporateOwners: ["1911 ALBERMARLE OWNERS CORP"],
  })
  const city = "us-ny-nyc"
  const housing = await post("investigations", {
    city,
    period,
    area: { origin },
    capability: "housing_conditions",
    snapshotId: "918a1b0876a67c259b656741758ead158dd6707e4dbfb9aaa33706c3367a0124",
  })
  expect(housing.summary).toMatchObject({
    complaints: 9,
    violations: 12,
    openViolations: 2,
    reportedProblems: { heat: 1, hotWater: 0, mold: 1, pests: 5 },
  })
  expect(housing.evidence).toContainEqual(
    expect.objectContaining({
      sourceId: "18680204",
      violationClass: "C",
      violationStatus: "Open",
      currentStatus: "FALSE CERTIFICATION",
    }),
  )
  for (const [i, radiusMeters] of [100, 250, 500].entries()) {
    const area = { origin, radiusMeters }
    const reports = await post("investigations", {
      city,
      area,
      period,
      capability: "service_requests",
      snapshotId: "678cb6c37d7aa500f94c5bd1429936572ebdfacc7485ce880733ecba0c247448",
    })
    expect(reports.summary).toEqual({
      noise: [203, 1438, 4393][i],
      illegal_parking: [39, 408, 1043][i],
      street_conditions: [3, 37, 176][i],
      sanitation: [25, 98, 453][i],
    })
    const inspections = await post("investigations", {
      city,
      area,
      period,
      capability: "rodent_inspections",
      snapshotId: "bd2f6296e5942455627a6bedb09f524070d552c4f6a60b266352703e6eeb9ac7",
    })
    expect(inspections.total).toBe([41, 158, 315][i])
    for (const [layer, [snapshotId, ...counts]] of Object.entries(layers)) {
      const nearby = await post("neighborhood", { layer, snapshotId, period, ...area })
      expect(nearby.total, `${layer} within ${radiusMeters} m`).toBe(counts[i])
      if (layer === "transit" && radiusMeters === 500) {
        expect(nearby.evidence[0].title).toBe("Church Av")
        expect(Math.round(nearby.evidence[0].distanceMeters)).toBe(293)
      }
    }
  }
})
