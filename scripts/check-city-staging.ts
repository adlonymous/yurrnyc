import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { readFileSync } from "node:fs"
import { strict as assert } from "node:assert"
import { cityCatalog, openCityIndex, queryCityIndex } from "./city-query.ts"

const url = new URL("https://yurrnyc-mcp-staging.adlonymous.workers.dev/mcp")
const db = openCityIndex()
assert(db)
const client = new Client({ name: "city-staging-check", version: "1" })
const token = readFileSync(".alchemy/city-mcp-token", "utf8").trim()
async function call(name: string, code: string) {
  const response = await client.callTool({ name, arguments: { code } })
  const data = response.structuredContent as Record<string, unknown> | undefined
  if (response.isError || !data)
    throw new Error(`Staging ${name}: ${String(data?.error).slice(0, 250)}`)
  return data
}
try {
  assert.equal((await fetch(url, { method: "POST", redirect: "manual" })).status, 401)
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { redirect: "error", headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
    "execute",
    "search",
  ])
  const discovery = await call(
    "search",
    "async catalog=>catalog.tables.map(t=>[t.name,t.release.snapshotId,t.release.rows])",
  )
  assert.deepEqual(
    discovery.result,
    cityCatalog(db).map((t) => [t.name, t.release.snapshotId, t.release.rows]),
  )
  const isolation = await call(
    "execute",
    `return [typeof process,await fetch("https://example.com").then(()=>"allowed",()=>"blocked")]`,
  )
  assert.deepEqual(isolation.result, ["undefined", "blocked"])
  console.log("Authenticated MCP discovery, snapshots and Dynamic Worker isolation verified")
  for (const input of [
    {
      from: "housing",
      matching: { from: "addresses", on: "bin", where: [["zip", "=", "11226"]] },
      where: [
        ["violationClass", "=", "C"],
        ["violationStatus", "=", "Open"],
      ],
      count: true,
    },
    {
      from: "requests",
      within: { latitude: 40.870331, longitude: -73.890127, radiusMeters: 100 },
      groupBy: ["topic"],
    },
    {
      from: "market",
      where: [
        ["area", "contains", "neighborhood:Brooklyn:"],
        ["month", "=", "2026-11"],
      ],
      groupBy: ["report"],
      limit: 5,
    },
  ]) {
    const local = queryCityIndex(db, input)
    const hosted = await call("execute", `return (await nyc.query(${JSON.stringify(input)})).rows`)
    assert.deepEqual(hosted.result, JSON.parse(JSON.stringify(local.rows)))
    assert.equal((hosted.sources as { queryId: string }[])[0]?.queryId, local.queryId)
    console.log("Verified Basin result and query ID:", input.from)
  }
  const investigation = await call(
    "execute",
    `return (await nyc.housing_conditions({area:{origin:{address:"2860 Grand Concourse, Bronx"}}})).total`,
  )
  assert.equal(typeof investigation.result, "number")
  console.log("Private staging investigation binding verified")
} finally {
  await client.close()
  db.close()
}
