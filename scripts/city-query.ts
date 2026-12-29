import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import type { DatabaseSync } from "node:sqlite"
import { distanceMeters } from "@yurrnyc/geospatial/distance"
import { z } from "zod"
import { neighborhoodLayers } from "../apps/api/src/neighborhood-layers.ts"

const datasets = [
  "addresses",
  "lots",
  "organizations",
  "housing",
  "requests",
  "inspections",
  "market",
  ...neighborhoodLayers,
] as const
const scalar = z.union([z.string().max(300), z.number()])
const field = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9]*$/)
  .max(60)
const selection = z.strictObject({
  from: z.enum(datasets),
  snapshotId: z.string().min(1).max(128).optional(),
  within: z
    .strictObject({
      latitude: z.number().min(40).max(42),
      longitude: z.number().min(-75).max(-73),
      radiusMeters: z.number().positive().max(5000),
    })
    .optional(),
  where: z
    .array(
      z.tuple([
        field,
        z.enum(["=", "!=", ">", ">=", "<", "<=", "contains", "in"]),
        z.union([scalar, z.array(scalar).min(1).max(200)]),
      ]),
    )
    .max(12)
    .default([]),
})
/** Shared analytics input schema for discovery and host-side validation. */
export const cityQuery = selection.extend({
  matching: selection.extend({ on: z.enum(["bin", "bbl"]) }).optional(),
  select: z.array(field).min(1).max(20).optional(),
  groupBy: z.array(field).min(1).max(4).optional(),
  count: z.literal(true).optional(),
  distinct: field.optional(),
  metric: z.tuple([z.enum(["avg", "sum", "min", "max"]), field]).optional(),
  orderBy: z.tuple([field, z.enum(["asc", "desc"])]).optional(),
  limit: z.int().min(1).max(200).default(50),
})

/** Structured city query options; distinct counts non-null values. */
export type CityQuery = z.input<typeof cityQuery>

/** Coverage and interpretation warnings shared across SQLite and Iceberg. */
export const cityDatasetNotes: Record<string, string> = {
  addresses:
    "NYC address points, ZIP, coordinates. Multiple points per BIN; aliases may be approximate. Join housing/organizations by bin.",
  lots: "PLUTO tax lots, construction year, units, ownership. A BBL may contain several buildings; lot totals are not building totals.",
  organizations:
    "Landlord portfolio leads: HPD registration labels, role agents or corporateOwners. Join by bin. Filtered, unique, lot-verified registrations only. A shared label does not prove identity or current ownership.",
  housing:
    "HPD linked buildings only. kind problem or violation. Count distinct complaintId for complaints. violationStatus Open/Close at extraction, violationClass e.g. C. Excludes unresolved BINs and conflicting rows.",
  requests:
    "311 reports including noise, parking and sanitation. Reports can overlap; do not add to HPD.",
  inspections: "Rodent inspection visits. Rat signs describe that visit only.",
  market:
    "StreetEasy market history: monthly neighborhood, borough and city observations. Missing/negative cells excluded. Asking rent is not paid rent. Cite StreetEasy.",
  transit: "Subway entrance points and routes; snapshot, not live service.",
  incidents: "Reported offenses with coarse locations. Cannot establish building safety.",
  amenities:
    "© OpenStreetMap contributors https://www.openstreetmap.org/copyright, ODbL. Internal use only.",
}

/** Open only the private projection selected by the MCP host. */
export function openCityIndex() {
  const path =
    process.env.YURRNYC_INDEX ?? new URL("../.alchemy/city-index.sqlite", import.meta.url)
  return existsSync(path)
    ? new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path, { readOnly: true })
    : undefined
}

function describeTable(db: DatabaseSync, name: (typeof datasets)[number]) {
  const row = db.prepare("SELECT metadata FROM releases WHERE name=?").get(name)
  if (!row) throw new Error(`City dataset unavailable: ${name}`)
  const fields = db
    .prepare("SELECT name FROM pragma_table_info(?)")
    .all(name)
    .map((r) => String(r.name))
  return {
    name,
    fields,
    notes: cityDatasetNotes[name] ?? `NYC ${name} inventory. Check source limitations.`,
    release: JSON.parse(String(row.metadata)),
  }
}

/** Search the installed city datasets without reading any evidence rows. */
export function cityCatalog(db: DatabaseSync) {
  return datasets
    .filter((name) => db.prepare("SELECT 1 FROM releases WHERE name=?").get(name))
    .map((name) => describeTable(db, name))
}

type CityBackend = {
  describe: (name: CityQuery["from"]) => ReturnType<typeof describeTable>
  table: (name: CityQuery["from"]) => string
  rowId: string
  position: string
  spatial: (
    scope: string,
    within: NonNullable<CityQuery["within"]>,
    lat: string,
    lon: string,
  ) => string
}
function compileSelection(backend: CityBackend, q: z.output<typeof selection>, scope: string) {
  const { fields, notes: warning, release } = backend.describe(q.from)
  if (q.snapshotId && q.snapshotId !== release.snapshotId) throw new Error("City snapshot mismatch")
  const column = (key: string) => {
    if (!fields.includes(key)) throw new Error(`Unknown ${q.from} column: ${key}`)
    return `"${key}"`
  }
  const values: (number | string)[] = []
  const filters = q.where.map(([key, op, value]) => {
    const c = key === "date" ? `substr(${column(key)},1,10)` : column(key)
    if (key === "date") {
      if (!release.fromInclusive || !release.toExclusive)
        throw new Error(`Undated city inventory: ${q.from}`)
      for (const date of Array.isArray(value) ? value : [value]) {
        if (typeof date !== "string" || !z.iso.date().safeParse(date).success || op === "contains")
          throw new Error("Use NYC calendar dates (YYYY-MM-DD) for date filters")
        if (
          date < release.fromInclusive ||
          date > release.toExclusive ||
          (date === release.toExclusive && op !== "<")
        )
          throw new Error(
            `Outside ${q.from} coverage: ${release.fromInclusive} to ${release.toExclusive} exclusive`,
          )
      }
    }
    if (Array.isArray(value)) {
      if (op !== "in") throw new Error("Only in accepts an array")
      values.push(...value)
      return `${c} IN (${value.map(() => "?").join(",")})`
    }
    if (op === "in") throw new Error("Expected array for in")
    values.push(value)
    return op === "contains" ? `${backend.position}(lower(${c}),lower(?))>0` : `${c} ${op} ?`
  })
  if (q.within) {
    filters.push(backend.spatial(scope, q.within, column("latitude"), column("longitude")))
  }
  return { filters, values, column, fields, release, warning }
}

/** Compile only known columns and bound values; truncation is explicit even for grouped queries. */
export function compileCityQuery(backend: CityBackend, input: unknown) {
  const q = cityQuery.parse(input)
  const { filters, values, column, fields, release, warning } = compileSelection(
    backend,
    q,
    "origin",
  )
  const match = q.matching
  const linked = match && compileSelection(backend, match, "linked")
  if (match && linked) {
    const where = linked.filters.length ? `WHERE ${linked.filters.join(" AND ")}` : ""
    filters.push(
      `${column(match.on)} IN (SELECT ${linked.column(match.on)} FROM ${backend.table(match.from)} ${where})`,
    )
    values.push(...linked.values)
  }
  const group = q.groupBy?.map(column) ?? []
  const aggregate = q.count || q.distinct || q.metric || group.length
  if (aggregate && q.select) throw new Error("Use groupBy instead of select with aggregates")
  if (q.metric && (q.count || q.distinct)) throw new Error("Choose either a metric or a count")
  if (
    q.metric &&
    ![
      "yearBuilt",
      "residentialUnits",
      "totalUnits",
      "buildings",
      "value",
      "latitude",
      "longitude",
      "duplicate",
    ].includes(q.metric[1])
  )
    throw new Error("Expected numeric metric field")
  const alias = q.metric ? "metric" : "count"
  const expression = q.metric
    ? `${q.metric[0]}(${column(q.metric[1])})`
    : `count(${q.distinct ? `DISTINCT ${column(q.distinct)}` : "*"})`
  const projection = aggregate
    ? [...group, `${expression} AS ${alias}`]
    : (q.select ?? fields).map(column)
  const [sort, direction] = q.orderBy ?? (aggregate ? [alias, "desc"] : ["", "asc"])
  if (aggregate && sort !== alias && !q.groupBy?.includes(sort))
    throw new Error(`Sort by ${alias} or a group field`)
  const order = sort ? `${aggregate && sort === alias ? alias : column(sort)} ${direction},` : ""
  const sql = `SELECT ${projection.join(",")} FROM ${backend.table(q.from)}
    ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
    ${group.length ? `GROUP BY ${group.join(",")}` : ""}
    ORDER BY ${order}${group.length ? group.join(",") : aggregate ? alias : backend.rowId} LIMIT ?`
  // Parse again so initial and replayed pins have identical schema order.
  const query = cityQuery.parse({
    ...q,
    snapshotId: release.snapshotId,
    ...(linked && { matching: { ...match, snapshotId: linked.release.snapshotId } }),
  })
  const queryId = createHash("sha256").update(JSON.stringify(query)).digest("hex")
  return {
    sql,
    values: [...values, q.limit + 1],
    finish: (rows: Record<string, unknown>[]) => ({
      rows: rows.slice(0, q.limit),
      truncated: rows.length > q.limit,
      query,
      queryId,
      release,
      warning,
      ...(linked && { matchingRelease: linked.release, matchingWarning: linked.warning }),
    }),
  }
}

/** Conservative NYC bounding box before the exact WGS84 predicate. */
export function cityBounds({
  latitude,
  longitude,
  radiusMeters,
}: NonNullable<CityQuery["within"]>) {
  return [
    latitude - radiusMeters / 110000,
    latitude + radiusMeters / 110000,
    longitude - radiusMeters / 80000,
    longitude + radiusMeters / 80000,
  ] as const
}

/** Local SQLite adapter uses prepared statements and WGS84 distance functions. */
export function queryCityIndex(db: DatabaseSync, input: unknown) {
  const plan = compileCityQuery(
    {
      describe: (name) => describeTable(db, name),
      table: (name) => `"${name}"`,
      rowId: "rowid",
      position: "instr",
      spatial(scope, within, lat, lon) {
        const [south, north, west, east] = cityBounds(within)
        db.function(`${scope}_meters`, { deterministic: true }, (y, x) =>
          distanceMeters({
            origin: within,
            destination: { latitude: Number(y), longitude: Number(x) },
          }),
        )
        return `${lat} BETWEEN ${south} AND ${north} AND ${lon} BETWEEN ${west} AND ${east} AND ${scope}_meters(${lat},${lon})<=${within.radiusMeters}`
      },
    },
    input,
  )
  return plan.finish(db.prepare(plan.sql).all(...plan.values))
}
