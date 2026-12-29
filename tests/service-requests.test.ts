import { createHash } from "node:crypto"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeAll, afterAll, it, expect } from "vitest"
import { createLocalWorker } from "../scripts/local-worker"
import { initializeInspections } from "../scripts/inspection-import"
import { importServiceRequests } from "../scripts/service-request-import"
import { serviceRequestSlices } from "../scripts/service-request-sources"
import { hpdPeriod } from "../scripts/hpd-sources"
import { publishAddresses } from "../scripts/address-import"

const runtime = createLocalWorker()
const directory = mkdtempSync(join(tmpdir(), "yurr-311-"))
function fixture(duplicate = false, dense = false) {
  const files = serviceRequestSlices().map((slice, i) => {
    const time = `${slice.start}T01:00:00.000`
    const rows =
      slice.dataset === "ygpa-z7cr"
        ? [String(i + 1)]
        : [
            `${i - 3},${time},NYPD,Noise - Residential,Closed,40.7,-74`,
            `${i}1,${time},DSNY,Dirty Condition,Open,40.7,-74`,
            `${i}2,${time},DOT,Street Condition,Closed,40.7008,-73.999`,
            `${i}3,${time},NYPD,Illegal Parking,Open,40.7,-74.0001`,
            `${i}4,${time},DEP,Noise,Closed,,`,
            `${i}5,${time},DOT,Sidewalk Condition,Open,40.7,-74`,
            ...Array.from(
              { length: dense && i === 4 ? 3065 : 65 },
              (_, j) => `${duplicate ? "4" : i}9${j},${time},DEP,Noise,Closed,40.7,-74`,
            ),
          ]
    const data = [slice.fields, ...rows].join("\n")
    writeFileSync(join(directory, slice.file), data)
    return {
      file: slice.file,
      sha256: createHash("sha256").update(data).digest("hex"),
      rows: rows.length,
      retrievedAt: "2026-12-22T00:00:00Z",
    }
  })
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(files))
}
const query = {
  city: "us-ny-nyc",
  capability: "service_requests",
  area: { origin: { address: "1 Main Street, Manhattan" }, radiusMeters: 100 },
  period: hpdPeriod,
}
const ask = (input: unknown, worker = runtime) =>
  worker.dispatchFetch("http://localhost/v1/investigations", {
    method: "POST",
    body: JSON.stringify(input),
  })
beforeAll(async () => {
  await initializeInspections(runtime)
  await publishAddresses(
    runtime,
    Buffer.from(
      "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom\n1,1,1,,MAIN ST,10001,1000001,POINT (-74 40.7)",
    ),
    Buffer.from("bin,doitt_id,base_bbl,mappluto_bbl\n1000001,1,1000010001,1000010001"),
    "2026-12-22T00:00:00Z",
    { points: 1, footprints: 1 },
  )
  fixture()
  await importServiceRequests(runtime, directory)
})
afterAll(async () => {
  await runtime.dispose()
  rmSync(directory, { recursive: true, force: true })
})
it("preserves a single location across storage parts and page boundaries", async () => {
  fixture(false, true)
  const worker = createLocalWorker()
  try {
    await initializeInspections(worker)
    const snapshotId = await importServiceRequests(worker, directory)
    const ids = new Set<string>()
    let request: object = {
      ...query,
      area: { origin: { latitude: 40.7, longitude: -74 }, radiusMeters: 100 },
      snapshotId,
      topic: "noise",
      period: { ...hpdPeriod, toExclusive: "2026-03-01" },
    }
    for (let i = 0; i < 13; i++) {
      const result = (await (await ask(request, worker)).json()) as {
        query: object
        total: number
        evidence: { sourceId: string }[]
        nextCursor: string | null
      }
      expect(result.total).toBe(3065)
      for (const e of result.evidence) ids.add(e.sourceId)
      expect(Boolean(result.nextCursor)).toBe(i < 12)
      request = { ...result.query, cursor: result.nextCursor }
    }
    expect(ids.size).toBe(3065)
  } finally {
    await worker.dispose()
  }
})
it("excludes HPD keys, missing coordinates and out-of-radius records", async () => {
  const result = await ask(query)
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({
    total: 272,
    summary: { noise: 260, sanitation: 4, street_conditions: 4, illegal_parking: 4 },
    snapshot: { stats: { excludedHpd: 4, excludedLocation: 4, indexed: 276 } },
  })
})
it("binds pages to the topic and both snapshots", async () => {
  const page = (await (await ask({ ...query, topic: "noise" })).json()) as {
    query: object
    nextCursor: string
    evidence: { sourceId: string }[]
  }
  expect(page.evidence).toHaveLength(250)
  const next = { ...page.query, cursor: page.nextCursor }
  expect((await ask({ ...next, topic: "sanitation" })).status).toBe(400)
  const last = (await (await ask(next)).json()) as typeof page
  expect(last.nextCursor).toBeNull()
  expect(new Set([...page.evidence, ...last.evidence].map((e) => e.sourceId)).size).toBe(260)
})
it("restricts dates and refuses unsupported topics", async () => {
  expect(
    await (await ask({ ...query, period: { ...hpdPeriod, toExclusive: "2026-03-01" } })).json(),
  ).toMatchObject({ total: 68 })
  expect((await ask({ ...query, topic: "housing" })).status).toBe(400)
  expect(
    (await ask({ ...query, period: { ...hpdPeriod, fromInclusive: "2024-12-01" } })).status,
  ).toBe(422)
})
it("replays a map query over MCP stdio across both pagination boundaries", async () => {
  const client = new Client({ name: "yurrnyc-contract", version: "1.0.0" })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["scripts/investigation-mcp.ts"],
    env: { YURRNYC_PORT: (await runtime.ready).port },
  })
  await client.connect(transport)
  try {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      "building_facts",
      "housing_conditions",
      "neighborhood",
      "rodent_inspections",
      "service_requests",
    ])
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true)
    const call = (args: Record<string, unknown>, name = "service_requests") =>
      client.callTool({ name, arguments: args })
    const direct = (await (await ask({ ...query, topic: "noise" })).json()) as {
      query: Record<string, unknown>
      queryId: string
      nextCursor: string
      evidence: { sourceId: string }[]
    }
    const last = (await (
      await ask({ ...direct.query, cursor: direct.nextCursor })
    ).json()) as typeof direct
    const ids: string[] = []
    let args: Record<string, unknown> | null = direct.query
    let pages = 0
    while (args) {
      const response = await call(args)
      expect(response.isError).toBe(false)
      const data = response.structuredContent as {
        queryId: string
        total: number
        evidence: { sourceId: string }[]
        nextArguments: Record<string, unknown> | null
      }
      expect(data).toMatchObject({
        queryId: direct.queryId,
        total: 260,
        summary: { noise: 260 },
        query: direct.query,
      })
      expect(data.evidence.length).toBeLessThanOrEqual(20)
      ids.push(...data.evidence.map((e) => e.sourceId))
      args = data.nextArguments
      if (!pages) expect((await call({ ...args, topic: "sanitation" })).isError).toBe(true)
      expect(++pages).toBeLessThanOrEqual(14)
    }
    expect(ids).toEqual([...direct.evidence, ...last.evidence].map((e) => e.sourceId))
    expect((await call({ area: query.area }, "housing_conditions")).isError).toBe(true)
    expect(
      (await call({ area: query.area }, "rodent_inspections")).structuredContent,
    ).toMatchObject({ status: 503 })
    expect(
      (await call({ area: { ...query.area, origin: { address: "99 Main Street, Manhattan" } } }))
        .structuredContent,
    ).toMatchObject({ status: 404 })
  } finally {
    await client.close()
  }
})
it("reads Worker pages in Code Mode without requiring a city index", async () => {
  const client = new Client({ name: "city-worker", version: "1" })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["scripts/city-mcp.ts"],
      env: {
        YURRNYC_PORT: (await runtime.ready).port,
        YURRNYC_INDEX: join(directory, "missing.sqlite"),
      },
    }),
  )
  try {
    const response = await client.callTool({
      name: "execute",
      arguments: {
        code: `
      const page=await nyc.service_requests(${JSON.stringify({ ...query, topic: "noise" })})
      const next=await nyc.service_requests(page.nextArguments)
      return [page.total, next.total, page.queryId === next.queryId]
    `,
      },
    })
    expect(response.structuredContent).toMatchObject({
      result: [260, 260, true],
      sources: [{ datasets: ["erm2-nwe9"], hasMore: true }, { hasMore: true }],
    })
  } finally {
    await client.close()
  }
})
it("rejects duplicate request IDs across quarters without replacing the release", async () => {
  fixture(true)
  await expect(importServiceRequests(runtime, directory)).rejects.toThrow("duplicate request")
  expect(await (await ask(query)).json()).toMatchObject({ total: 272 })
})
