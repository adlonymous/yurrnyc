import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { performance } from "node:perf_hooks"
import { parse } from "csv-parse/sync"
import { build } from "esbuild"
import { latLngToCell } from "h3-js"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import reference from "../../catalog/research/nyc-spatial-reference.json" with { type: "json" }

type EventRow = { id: string; latitude: number; longitude: number }
type Result = { ids: string[]; gets: number; bytes: number; rowsRead: number; checks: number }
const sourceDir = process.env.NYC_SOURCE_DIR
const host = process.env.BENCH_URL
const secret = process.env.BENCH_SECRET
const repeats = Number(process.env.BENCH_REPEATS ?? (host ? 4 : 10))
if (host) {
  assert(/^https:\/\/yurrspatialprobe-[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(host))
  assert(secret && secret.length >= 32)
}
async function remote(path: string, body: string) {
  const response = await fetch(`${host}/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok)
    throw new Error(
      `Benchmark ${path}: ${response.status} ${(await response.text()).slice(0, 220)}`,
    )
  return response
}
assert(Number.isSafeInteger(repeats) && repeats > 0 && repeats <= 100)
const points: Record<string, string>[] = parse(
  readFileSync("catalog/research/nyc-spatial-points.csv"),
  { columns: true },
)
const digest = (ids: string[]) =>
  createHash("sha256").update(ids.toSorted().join("\n")).digest("hex")
const partitions = reference.origins.map((origin) => {
  const rows: EventRow[] = []
  const expected = new Map<number, string>()
  if (sourceDir) {
    const source: Record<string, string>[] = JSON.parse(
      readFileSync(join(sourceDir, `nyc-spatial-${origin.bin}.json`), "utf8"),
    )
    for (const r of source)
      rows.push({
        id: String(r[":id"]),
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
      })
    assert.equal(
      digest(rows.map((r) => r.id)),
      origin.candidateIdsSha256,
      "Source snapshot changed",
    )
    for (const test of origin.expected) expected.set(test.radiusMeters, test.idSetSha256)
  } else {
    const distances: number[] = []
    for (const point of points.filter((p) => p.origin_bin === origin.bin)) {
      for (let copy = 0; copy < Number(point.row_count); copy++) {
        distances.push(Number(point.wgs84_meters))
        rows.push({
          id: `fixture-${origin.bin}-${rows.length}`,
          latitude: Number(point.latitude),
          longitude: Number(point.longitude),
        })
      }
    }
    for (const test of origin.expected)
      expected.set(
        test.radiusMeters,
        digest(rows.filter((_, i) => distances[i]! <= test.radiusMeters).map((r) => r.id)),
      )
  }
  assert.equal(rows.length, origin.candidates)
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
  return { origin, rows, expected }
})
const bundle = await build({
  entryPoints: ["scripts/benchmarks/spatial-worker.ts"],
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  write: false,
})
function runtime() {
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-12-01",
      r2Buckets: ["DATA"],
      d1Databases: ["INDEX"],
    }),
  )
}
async function seed(mf?: Miniflare) {
  const bucket = await mf?.getR2Bucket("DATA")
  const db = await mf?.getD1Database("INDEX")
  if (db) await db.exec("CREATE TABLE events (bin TEXT, id TEXT, latitude REAL, longitude REAL)")
  else await (await remote("init", "{}")).text()
  for (const {
    origin: { bin },
    rows,
  } of partitions) {
    const objects: [string, string][] = [[`${bin}/full`, JSON.stringify(rows)]]
    const groups = new Map<string, { latitude: number; longitude: number; ids: string[] }>()
    for (const { latitude, longitude, id } of rows) {
      const key = `${latitude},${longitude}`
      if (!groups.has(key)) groups.set(key, { latitude, longitude, ids: [] })
      groups.get(key)!.ids.push(id)
    }
    objects.push([`${bin}/grouped`, JSON.stringify([...groups.values()])])
    const cells = new Map<string, EventRow[]>()
    for (const row of rows) {
      const key = `${bin}/${latLngToCell(row.latitude, row.longitude, 9)}`
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push(row)
    }
    const manifest = []
    for (const [key, group] of cells) {
      const lats = group.map((p) => p.latitude),
        lons = group.map((p) => p.longitude)
      manifest.push({
        key,
        south: Math.min(...lats),
        north: Math.max(...lats),
        west: Math.min(...lons),
        east: Math.max(...lons),
      })
      objects.push([key, JSON.stringify(group)])
    }
    objects.push([`${bin}/manifest`, JSON.stringify(manifest)])
    if (bucket) {
      for (const [key, value] of objects) await bucket.put(key, value)
    } else {
      await (await remote("objects", JSON.stringify(objects))).text()
    }
    for (let i = 0; i < rows.length; i += 1000) {
      if (!db) {
        await (await remote("rows", JSON.stringify({ bin, rows: rows.slice(i, i + 1000) }))).text()
        continue
      }
      const batch = []
      for (let j = i; j < Math.min(rows.length, i + 1000); j += 25) {
        const chunk = rows.slice(j, Math.min(j + 25, rows.length))
        batch.push(
          db
            .prepare(`INSERT INTO events VALUES ${chunk.map(() => "(?,?,?,?)").join(",")}`)
            .bind(...chunk.flatMap((r) => [bin, r.id, r.latitude, r.longitude])),
        )
      }
      await db.batch(batch)
    }
  }
  if (db) await db.exec("CREATE INDEX bounds ON events(bin,latitude,longitude,id)")
  else await (await remote("index", "{}")).text()
}
const strategies = ["scan", "box", "grouped", "h3", "d1"]
type Sample = Omit<Result, "ids"> & { run: number; bin: string; radius: number; ms: number }
async function measure() {
  const mf = host ? undefined : runtime()
  try {
    if (mf) {
      await mf.ready
      await seed(mf)
    }
    const all = strategies.map(() => [] as Sample[])
    let offset = 0
    for (let run = 0; run <= repeats; run++) {
      for (const { origin, expected } of partitions) {
        for (const test of origin.expected) {
          // Interleave strategies and rotate which one goes first for each case.
          for (let i = 0; i < strategies.length; i++) {
            const index = (offset + run + i) % strategies.length
            const strategy = strategies[index]!
            const { bin, latitude, longitude } = origin
            const body = JSON.stringify({
              strategy,
              bin,
              latitude,
              longitude,
              radius: test.radiusMeters,
            })
            const start = performance.now()
            const response = mf
              ? await mf.dispatchFetch("http://localhost/", { method: "POST", body })
              : await remote("query", body)
            const text = await response.text()
            const ms = performance.now() - start
            assert.equal(response.status, 200, text.slice(0, 200))
            const { ids, ...metrics } = JSON.parse(text) as Result
            const name = `${strategy} ${origin.borough} ${test.radiusMeters}m`
            assert.equal(ids.length, test.count, name)
            assert.equal(digest(ids), expected.get(test.radiusMeters), name)
            all[index]!.push({ run, bin, radius: test.radiusMeters, ms, ...metrics })
          }
          offset++
        }
      }
    }
    return all.map((samples, index) => {
      const warm = samples.filter((s) => s.run > 0)
      const times = warm.map((s) => s.ms).sort((a, b) => a - b)
      const round = (n: number) => Number(n.toFixed(3))
      const mean = (key: "gets" | "bytes" | "checks" | "rowsRead") =>
        round(warm.reduce((n, s) => n + s[key], 0) / warm.length)
      return {
        strategy: strategies[index],
        requests: samples.length,
        firstMs: round(samples[0]!.ms),
        warmP50Ms: round(times[Math.ceil(times.length * 0.5) - 1]!),
        warmP95Ms: round(times[Math.ceil(times.length * 0.95) - 1]!),
        meanGets: mean("gets"),
        meanR2Bytes: mean("bytes"),
        meanD1Rows: mean("rowsRead"),
        meanChecks: mean("checks"),
        ...(process.env.BENCH_RAW === "1" ? { samples } : {}),
      }
    })
  } finally {
    await mf?.dispose()
  }
}
if (host && process.env.BENCH_REUSE !== "1") await seed()
const results = await measure()
console.log(
  JSON.stringify(
    {
      runtime: host ? "cloudflare" : "miniflare",
      source: sourceDir ? "portal" : "expanded",
      repeats,
      results,
    },
    null,
    2,
  ),
)
