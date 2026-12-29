import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { investigationServer } from "./investigation-mcp.ts"
import { z } from "zod"
import {
  cityCatalog,
  cityQuery,
  openCityIndex,
  queryCityIndex,
  type CityQuery,
} from "./city-query.ts"

const client = new Client({ name: "city-sdk", version: "1.0.0" })
const [local, remote] = InMemoryTransport.createLinkedPair()
await investigationServer.connect(remote)
await client.connect(local)
const { tools } = await client.listTools()
const examples: Record<string, string> = {
  housing_conditions: `{area:{origin:{address:"2860 Grand Concourse, Bronx"}}}`,
  service_requests: `{area:{origin:{latitude:40.870331,longitude:-73.890127},radiusMeters:250},topic:"noise"}`,
  rodent_inspections: `{area:{origin:{latitude:40.870331,longitude:-73.890127},radiusMeters:250}}`,
  neighborhood: `{origin:{address:"2860 Grand Concourse, Bronx"},layer:"transit",radiusMeters:250}`,
  building_facts: `{origin:{address:"2860 Grand Concourse, Bronx"}}`,
}
const analytics = `await nyc.query({from, where?:[[field, operator, value]], select?:fields[], groupBy?:fields[], count?:true, distinct?:field, orderBy?:[field,"asc"|"desc"], limit?:1..200, snapshotId?})
Operators = != < <= > >= contains (case insensitive) in (array). Filters AND together. NYC date filters use YYYY-MM-DD, >= start and < end. groupBy defaults to count. distinct counts unique non-null values. Alternatively metric:["sum"|"avg"|"min"|"max",numericField] returns metric. Omit select for aggregates. Returns {rows,truncated,queryId,query,release,warning}; default limit 50. Never infer totals from truncated rows.
Optional within:{latitude,longitude,radiusMeters} uses straight-line WGS84 up to 5000 m for tables with coordinates. Optional matching:{from,on:"bin"|"bbl",where?,within?,snapshotId?} filters by all matching identifiers without multiplying rows. IDs and ZIP are strings.`

/** Discover methods and columns, including which releases are installed on this host. */
export function searchCitySdk(query: string, full = false) {
  const db = openCityIndex()
  try {
    const terms = query
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter(Boolean)
    const matches = (text: string) =>
      !terms.length || terms.some((t) => text.toLowerCase().includes(t))
    const tables = db ? cityCatalog(db) : []
    const methods = tools.filter((t) => matches(`${t.name} ${t.description}`))
    return {
      usage:
        "Write an async function body with return. Up to 16 reads. Use indexed tables for citywide analysis. Worker methods require pnpm dev. Their totals cover all pages; pass nextArguments unchanged for more evidence.",
      ...(full && db ? { querySchema: z.toJSONSchema(cityQuery, { io: "input" }) } : {}),
      analytics: db
        ? analytics
        : "No city index installed. Build with pnpm build:city-index PATH_TO_D1_SQLITE.",
      example: `return await nyc.query({from:"housing",where:[["violationClass","=","C"],["violationStatus","=","Open"]],groupBy:["bin"],limit:10})`,
      available: [...tables.map((t) => t.name), ...tools.map((t) => t.name)],
      tables: tables.filter((t) => matches([t.name, t.notes, ...t.fields].join(" "))),
      methods: methods.map((t) => ({
        name: t.name,
        description: t.description,
        example: `return await nyc.${t.name}(${examples[t.name]})`,
        ...(full || (terms.length && methods.length <= 2) ? { schema: t.inputSchema } : {}),
      })),
    }
  } finally {
    db?.close()
  }
}

/** Each sandbox gets an independent source trace, outside the guest's control. */
export function createCitySdk() {
  const db = openCityIndex()
  const sources: Record<string, unknown>[] = []
  async function read(name: string, args: CityQuery | Record<string, unknown>) {
    if (name === "query") {
      if (!db)
        throw new Error("City index unavailable. Run pnpm build:city-index PATH_TO_D1_SQLITE.")
      const { rows, ...trace } = queryCityIndex(db, args)
      sources.push(trace)
      return { ...trace, rows }
    }
    if (!tools.some((t) => t.name === name)) throw new Error("Unknown NYC method")
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent as Record<string, unknown> | undefined
    if (response.isError || !data)
      throw new Error(JSON.stringify(data ?? response.content).slice(0, 5000))
    const {
      queryId,
      query,
      datasets,
      manifest,
      snapshot,
      warnings,
      lotIssue,
      registrationIssue,
      nextArguments,
    } = data
    sources.push({
      name,
      queryId,
      query,
      datasets,
      manifest,
      snapshot,
      warnings,
      lotIssue,
      registrationIssue,
      hasMore: !!nextArguments,
    })
    return data
  }
  return { names: ["query", ...tools.map((t) => t.name)], read, sources, close: () => db?.close() }
}
