import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { expect, it } from "vitest"
import { buildCityWorker } from "../scripts/build-city-worker"
import { searchCitySdk } from "../scripts/city-sdk"
import { DatabaseSync } from "node:sqlite"
import { queryCityBasin } from "../scripts/city-basin"
import { queryCityIndex } from "../scripts/city-query"

const namespace = "city_v1_" + "0".repeat(24)
const table = { name: "housing" as const, fields: ["bin"], release: { snapshotId: "h1" } }

it("runs the bundled MCP through real Dynamic Workers with isolated RPC reads", async () => {
  const catalog = {
    ...searchCitySdk("", true),
    tables: [{ ...table, notes: "test" }],
    available: ["housing"],
  }
  const script = await buildCityWorker(namespace, [table], catalog)
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      workerLoaders: { LOADER: {} },
      bindings: {
        MCP_TOKEN: "test",
        ACCOUNT: "0".repeat(32),
        BASIN_TOKEN: "test",
        SERVICE_KEY: "test",
      },
      outboundService: async (req) => {
        if (new URL(req.url).host !== "api.sql.cloudflarestorage.com")
          return new Response("unexpected network")
        return Response.json({ success: true, result: { rows: [{ count: 3 }] } })
      },
    }),
  )
  const call = async (name: string, code: string) => {
    const r = await runtime.dispatchFetch("http://localhost/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test",
        Accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { code } },
      }),
    })
    expect(r.status).toBe(200)
    return ((await r.json()) as { result: { structuredContent: unknown } }).result.structuredContent
  }
  try {
    expect((await runtime.dispatchFetch("http://localhost/mcp")).status).toBe(401)
    expect(await call("search", "async catalog=>catalog.tables.map(t=>t.name)")).toEqual({
      result: ["housing"],
      sources: [],
    })
    expect(
      await call(
        "execute",
        `return [typeof process,await fetch("https://example.com").then(()=>"allowed",()=>"blocked")]`,
      ),
    ).toMatchObject({ result: ["undefined", "blocked"] })
    expect(
      await call("execute", `async nyc=>(await nyc.query({from:"housing",count:true})).rows`),
    ).toMatchObject({ result: [{ count: 3 }], sources: [{ release: { snapshotId: "h1" } }] })
    expect(await call("execute", `return nyc.query({from:"other"})`)).toHaveProperty("error")
  } finally {
    await runtime.dispose()
  }
})

it("matches local query IDs, exact distances and linked counts with the Basin SQL compiler", async () => {
  const db = new DatabaseSync(":memory:")
  db.exec(`CREATE TABLE releases(name,metadata);INSERT INTO releases VALUES ('housing','{"snapshotId":"h1"}'),('addresses','{"snapshotId":"a1"}');
  CREATE TABLE housing(bin);INSERT INTO housing VALUES ('a''?'),('a''?'),('b');
  CREATE TABLE addresses(bin,latitude,longitude);INSERT INTO addresses VALUES ('a''?',40.7,-74),('b',40.70085,-74.001);`)
  const input = {
    from: "housing",
    where: [["bin", "=", "a'?"]],
    count: true,
    matching: {
      from: "addresses",
      on: "bin",
      within: { latitude: 40.7, longitude: -74, radiusMeters: 100 },
    },
  }
  const tables = [
    { ...table, notes: "" },
    {
      name: "addresses" as const,
      fields: ["bin", "latitude", "longitude"],
      notes: "",
      release: { snapshotId: "a1" },
    },
  ]
  try {
    const local = queryCityIndex(db, input)
    const hosted = await queryCityBasin(namespace, tables, input, async (sql) =>
      db
        .prepare(
          sql
            .replaceAll(namespace + ".", "")
            .replaceAll("city_row_id", "rowid")
            .replace("SELECT rowid,", "SELECT rowid AS city_row_id,"),
        )
        .all(),
    )
    expect(hosted.rows).toEqual([{ count: 2 }])
    expect(hosted.queryId).toEqual(local.queryId)
    await expect(
      queryCityBasin(namespace, tables, input, async () => Array(1001).fill({})),
    ).rejects.toThrow("reduce radius")
  } finally {
    db.close()
  }
})
