import { distanceMeters } from "@yurrnyc/geospatial/distance"
import { cityBounds, cityQuery, compileCityQuery, type CityQuery } from "./city-query.ts"

type Table = ReturnType<Parameters<typeof compileCityQuery>[0]["describe"]>
type Rows = Record<string, unknown>[]
type RunSql = (sql: string) => Promise<Rows>

// Basin REST takes one SQL string. Only substitute placeholders in the trusted plan.
function literal(value: string | number) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value !== "string" || value.includes("\\") || value.includes("\0"))
    throw new Error("Unsupported Basin filter value")
  return `'${value.replaceAll("'", "''")}'`
}

/** Query the pinned staging warehouse. The API credential never enters a guest isolate. */
export function basinSqlReader(account: string, token: string, signal: AbortSignal): RunSql {
  if (!/^[a-f0-9]{32}$/.test(account) || !token) throw new Error("Missing Basin configuration")
  return async (query) => {
    const response = await fetch(
      `https://api.sql.cloudflarestorage.com/api/v1/accounts/${account}/basin-sql/query/yurrnyc-mcp-staging`,
      {
        method: "POST",
        redirect: "manual",
        signal,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      },
    )
    if (!response.ok)
      throw new Error(
        `Basin SQL failed (${response.status}); check permissions or narrow the query`,
      )
    const data = (await response.json()) as {
      success: boolean
      result: { rows: Rows; schema: { name: string }[] }
    }
    if (!data.success || !Array.isArray(data.result?.rows))
      throw new Error("Invalid Basin SQL response")
    return data.result.rows.map((row) =>
      Array.isArray(row)
        ? Object.fromEntries(data.result.schema.map(({ name }, i) => [name, row[i]]))
        : row,
    )
  }
}

/** Exact radius queries reject overly dense bounding boxes before aggregation. */
export async function queryCityBasin(
  namespace: string,
  tables: Table[],
  input: unknown,
  run: RunSql,
) {
  if (!/^city_v1_[a-f0-9]{24}$/.test(namespace)) throw new Error("Invalid city namespace")
  const q = cityQuery.parse(input)
  const table = (name: CityQuery["from"]) => `${namespace}."${name}"`
  const areas = new Map<
    string,
    { from: CityQuery["from"]; within: NonNullable<CityQuery["within"]> }
  >()
  const plan = compileCityQuery(
    {
      table,
      rowId: "city_row_id",
      position: "strpos",
      describe(name) {
        const metadata = tables.find((t) => t.name === name)
        if (!metadata) throw new Error(`City dataset unavailable: ${name}`)
        return metadata
      },
      spatial(scope, within) {
        areas.set(scope, { from: scope === "origin" ? q.from : q.matching!.from, within })
        return `@${scope}@`
      },
    },
    q,
  )
  let sql = plan.sql
  for (const [scope, { from, within }] of areas) {
    const [south, north, west, east] = cityBounds(within)
    const candidates = await run(
      `SELECT city_row_id,latitude,longitude FROM ${table(from)} WHERE latitude BETWEEN ${south} AND ${north} AND longitude BETWEEN ${west} AND ${east} LIMIT 1001`,
    )
    if (candidates.length > 1000)
      throw new Error("More than 1000 nearby candidates; reduce radiusMeters")
    const ids = candidates
      .filter(
        (row) =>
          distanceMeters({
            origin: within,
            destination: { latitude: Number(row.latitude), longitude: Number(row.longitude) },
          }) <= within.radiusMeters,
      )
      .map((row) => {
        const id = Number(row.city_row_id)
        if (!Number.isSafeInteger(id)) throw new Error("Invalid city row ID")
        return id
      })
    sql = sql.replace(`@${scope}@`, ids.length ? `city_row_id IN (${ids.join(",")})` : "1=0")
  }
  let i = 0
  const rows = await run(sql.replaceAll("?", () => literal(plan.values[i++]!)))
  return plan.finish(rows)
}
