import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { createCityHttpServer } from "../scripts/city-mcp-http"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterAll, beforeAll, expect, it } from "vitest"
import { queryCityIndex } from "../scripts/city-query"

const directory = mkdtempSync(join(tmpdir(), "city-mcp-"))
const path = join(directory, "index.sqlite")
const db = new DatabaseSync(path)
const client = new Client({ name: "city-tests", version: "1" })
const execute = (code: string) => client.callTool({ name: "execute", arguments: { code } })

beforeAll(async () => {
  db.exec(`
    CREATE TABLE releases(name,metadata);
    INSERT INTO releases VALUES ('housing','{"snapshotId":"h1"}'),('addresses','{"snapshotId":"a1"}');
    CREATE TABLE housing(bin,complaintId);
    INSERT INTO housing VALUES ('1','10'),('1','10'),('1','11'),('2','12');
    CREATE TABLE addresses(bin,latitude,longitude);
    INSERT INTO addresses VALUES ('1',40.7,-74),('1',40.7001,-74),('2',40.8,-74);
    INSERT INTO releases VALUES ('requests','{"snapshotId":"r1","fromInclusive":"2025-12-01","toExclusive":"2026-12-01"}');
    CREATE TABLE requests(date,latitude);
    INSERT INTO requests VALUES ('2025-12-01T23:59:59',40.7),('2025-12-02T00:00:00',40.8);
  `)
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["scripts/city-mcp.ts"],
      env: { YURRNYC_INDEX: path },
    }),
  )
})

it("uses local calendar days for timestamp filters and rejects missing coverage", () => {
  const sample = (date: string) =>
    queryCityIndex(db, {
      from: "requests",
      where: [["date", "=", date]],
      metric: ["max", "latitude"],
    })
  expect(sample("2025-12-01").rows).toEqual([{ metric: 40.7 }])
  expect(() => sample("2026-12-01")).toThrow("Outside requests coverage")
})
afterAll(async () => {
  await client.close()
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

it("discovers only installed tables and the existing Worker methods", async () => {
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(["execute", "search"])
  const search = await client.callTool({ name: "search", arguments: { query: "complaintId" } })
  expect(search.structuredContent).toMatchObject({
    tables: [{ name: "housing" }],
    available: expect.arrayContaining(["housing_conditions", "addresses"]),
  })
})

it("runs discovery code with schemas but no data bridge", async () => {
  const search = await client.callTool({
    name: "search",
    arguments: {
      code: `async catalog => ({
    tables:catalog.tables.map(t=>t.name),
    methods:catalog.methods.filter(m=>m.schema).length,
    limit:catalog.querySchema.properties.limit.maximum,
    globals:[typeof bridge,typeof nyc,typeof fetch,typeof process]
  })`,
    },
  })
  expect(search.structuredContent).toMatchObject({
    result: {
      tables: ["addresses", "housing", "requests"],
      methods: 5,
      limit: 200,
      globals: Array(4).fill("undefined"),
    },
    sources: [],
  })
  expect(
    (await execute(`async () => (await nyc.query({from:"housing", count:true})).rows`))
      .structuredContent,
  ).toMatchObject({ result: [{ count: 4 }], sources: [{ release: { snapshotId: "h1" } }] })
})

it("serves stateless authenticated MCP over loopback with the same tools", async () => {
  expect(() => createCityHttpServer(undefined)).toThrow("YURRNYC_MCP_TOKEN")
  const token = randomBytes(32).toString("base64url")
  const server = createCityHttpServer(token).listen(0, "127.0.0.1")
  await once(server, "listening")
  const remote = new Client({ name: "city-http-test", version: "1" })
  try {
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Expected loopback listener")
    const url = new URL(`http://127.0.0.1:${address.port}/mcp`)
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" }
    expect((await fetch(url)).status).toBe(401)
    expect((await fetch(url, { headers })).status).toBe(405)
    expect(
      (await fetch(url, { headers: { ...headers, origin: "https://example.org" } })).status,
    ).toBe(403)
    expect((await fetch(url, { method: "POST", headers, body: "x".repeat(128001) })).status).toBe(
      413,
    )
    await remote.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
    expect((await remote.listTools()).tools.map((t) => t.name).sort()).toEqual([
      "execute",
      "search",
    ])
    expect(
      (
        await remote.callTool({
          name: "execute",
          arguments: { code: "async nyc => [typeof nyc.query,typeof process]" },
        })
      ).structuredContent,
    ).toMatchObject({ result: ["function", "undefined"] })
  } finally {
    await remote.close()
    server.close()
    server.closeAllConnections()
  }
})

it("counts across all matching addresses without duplicating records and pins both snapshots", () => {
  const result = queryCityIndex(db, {
    from: "housing",
    count: true,
    matching: {
      on: "bin",
      from: "addresses",
      within: { latitude: 40.7, longitude: -74, radiusMeters: 100 },
    },
  })
  expect(result).toMatchObject({
    rows: [{ count: 3 }],
    query: { snapshotId: "h1", matching: { snapshotId: "a1" } },
  })
  expect(queryCityIndex(db, result.query).queryId).toBe(result.queryId)
  expect(() => queryCityIndex(db, { ...result.query, snapshotId: "old" })).toThrow(
    "snapshot mismatch",
  )
})

it("runs chained and concurrent reads with independent evidence metadata", async () => {
  const result = await execute(`
    const top=await nyc.query({from:"housing",distinct:"complaintId",groupBy:["bin"],limit:1})
    top.release.snapshotId="forged"
    const [a,b]=await Promise.all(["addresses","housing"].map(from=>nyc.query({from,count:true,where:[["bin","in",top.rows.map(r=>r.bin)]]})))
    return [top.rows,a.rows,b.rows]`)
  expect(result.structuredContent).toMatchObject({
    result: [[{ bin: "1", count: 2 }], [{ count: 2 }], [{ count: 3 }]],
    sources: [
      { truncated: true, release: { snapshotId: "h1" } },
      { truncated: false },
      { truncated: false },
    ],
  })
})

it("rejects arbitrary identifiers and binds literal values", () => {
  expect(() => queryCityIndex(db, { from: "sqlite_schema" })).toThrow()
  expect(() => queryCityIndex(db, { from: "housing", select: ["secret"] })).toThrow(
    "Unknown housing column",
  )
  expect(queryCityIndex(db, { from: "housing", where: [["bin", "=", "' OR 1=1"]] }).rows).toEqual(
    [],
  )
})

it("isolates each guest and enforces runtime, read and output budgets", async () => {
  expect(
    (await execute("return [typeof process,typeof fetch,typeof require]")).structuredContent,
  ).toMatchObject({ result: ["undefined", "undefined", "undefined"] })
  for (const code of [
    "while(true){}",
    "return 'x'.repeat(65000)",
    `for(let i=0;i<17;i++) await nyc.query({from:"housing"})`,
  ]) {
    expect((await execute(code)).isError).toBe(true)
  }
  expect((await execute("return 42")).structuredContent).toMatchObject({ result: 42 })
})
