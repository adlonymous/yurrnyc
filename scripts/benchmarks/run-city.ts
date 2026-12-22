import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import reference from "../../catalog/research/nyc-spatial-reference.json" with { type: "json" }

const host = process.env.BENCH_URL
const secret = process.env.BENCH_SECRET
assert(host && /^https:\/\/yurrcityprobe-[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(host))
assert(secret && secret.length >= 32)
async function post(path: string, data: unknown) {
  const response = await fetch(`${host}/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  })
  const text = await response.text()
  assert.equal(response.status, 200, `${path}: ${text.slice(0, 180)}`)
  return {
    result: JSON.parse(text) as {
      count: number
      ids: string[]
      next: number | null
      checks: number
      rowsRead: number
      sqlMs: number
    },
    bytes: Buffer.byteLength(text),
  }
}

async function seed(directory: string) {
  type Group = [number, number, string[]]
  const cells = new Map<string, Map<string, Group>>()
  const ids = new Set<string>()
  for (let year = 2021; year <= 2025; year++) {
    const rows: Record<string, string>[] = parse(readFileSync(join(directory, `${year}.csv`)), {
      columns: true,
    })
    for (const row of rows) {
      const id = row[":id"],
        lat = Number(row.latitude),
        lon = Number(row.longitude)
      assert(id && !ids.has(id) && lat >= 40.45 && lat <= 40.95 && lon >= -74.3 && lon <= -73.65)
      ids.add(id)
      const key = `${Math.floor(lat * 200)}:${Math.floor(lon * 200)}`
      const position = `${lat},${lon}`
      if (!cells.has(key)) cells.set(key, new Map())
      const groups = cells.get(key)!
      if (!groups.has(position)) groups.set(position, [lat, lon, []])
      groups.get(position)![2].push(id)
    }
  }
  assert.equal(
    ids.size,
    1109871,
    "Different citywide snapshot; revalidate references before loading",
  )
  const entries = Array.from(cells, ([key, groups]) => [
    key,
    Array.from(groups.values())
      .map(([lat, lon, events]) => [lat, lon, events.sort()])
      .sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1])),
  ])
  const sourceIdsSha256 = createHash("sha256")
    .update([...ids].sort().join("\n"))
    .digest("hex")
  assert.equal(sourceIdsSha256, "512c93831ad3eb31f62d9d728c3c77a90c3d740b051c53df36027a0551b97a69")
  assert.equal(entries.length, 2862)
  console.error({ rows: ids.size, cells: entries.length, sourceIdsSha256 })
  await post("init", {})
  for (let i = 0; i < entries.length; i += 40) await post("seed", entries.slice(i, i + 40))
}
if (process.env.BENCH_REUSE !== "1") {
  assert(process.env.NYC_CITY_DIR)
  await seed(process.env.NYC_CITY_DIR)
}
const cases = reference.origins.flatMap((o) =>
  o.expected.map((test) => ({
    borough: o.borough,
    point: { latitude: o.latitude, longitude: o.longitude, radius: test.radiusMeters },
    test,
  })),
)
type Case = (typeof cases)[number]
const digest = (ids: string[]) =>
  createHash("sha256").update(ids.toSorted().join("\n")).digest("hex")
const prefixes = new Map<string, string[]>()
for (const { point, test, borough } of cases) {
  const ids: string[] = []
  let offset: number | null = 0
  do {
    const page = await post("query", { ...point, mode: "page", offset })
    assert.equal(page.result.count, test.count)
    assert.equal(page.result.ids.length, Math.min(250, test.count - offset))
    if (!offset) prefixes.set(`${borough}:${point.radius}`, page.result.ids)
    ids.push(...page.result.ids)
    offset = page.result.next
    assert.equal(offset, ids.length < test.count ? ids.length : null)
  } while (offset !== null)
  assert.equal(digest(ids), test.idSetSha256, `${borough} ${point.radius}`)
}
async function measure(c: Case, mode: string) {
  const start = performance.now()
  const { result, bytes } = await post("query", { ...c.point, mode, offset: 0 })
  const ms = Number((performance.now() - start).toFixed(3))
  assert.equal(result.count, c.test.count)
  if (mode === "summary") assert.deepEqual(result.ids, [])
  if (mode === "all") assert.equal(digest(result.ids), c.test.idSetSha256)
  if (mode === "page") assert.deepEqual(result.ids, prefixes.get(`${c.borough}:${c.point.radius}`))
  return { ms, bytes, sqlMs: result.sqlMs, rowsRead: result.rowsRead, checks: result.checks }
}
const modes = ["summary", "page", "all"]
const results = []
for (const concurrency of [1, 5]) {
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 3; i++) {
      const mode = modes[(i + round) % 3]!
      const samples = []
      const start = performance.now()
      for (let j = 0; j < cases.length; j += concurrency) {
        samples.push(
          ...(await Promise.all(cases.slice(j, j + concurrency).map((c) => measure(c, mode)))),
        )
      }
      results.push({
        concurrency,
        round,
        mode,
        elapsedMs: Math.round(performance.now() - start),
        samples,
      })
    }
  }
}
console.log(JSON.stringify(results))
