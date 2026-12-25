import { createHash, randomBytes } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { expect, it, vi } from "vitest"
import {
  stagingDatabasePath,
  createStagingRuntime,
  exportStagingArchive,
  exportStagingTables,
  stagingTables,
} from "../scripts/staging-export.ts"
import { handleStagingRequest } from "../scripts/staging-gate.ts"

it("protects the built Worker and asset router together in workerd", async () => {
  const key = randomBytes(32).toString("hex")
  const bundle = await build({
    entryPoints: ["scripts/staging-worker.mjs"],
    format: "esm",
    bundle: true,
    write: false,
  })
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-12-01",
      bindings: { STAGING_KEY_SHA256: createHash("sha256").update(key).digest("hex") },
      r2Buckets: ["SNAPSHOTS"],
      assets: {
        directory: "apps/api/dist/public",
        binding: "ASSETS",
        run_worker_first: true,
        routerConfig: { has_user_worker: true },
      },
      ratelimits: {
        API_LIMIT: { namespace_id: "101", simple: { limit: 5, period: 60 } },
        ASSET_LIMIT: { namespace_id: "102", simple: { limit: 5, period: 60 } },
      },
    }),
  )
  try {
    const snapshot = "d".repeat(64)
    const bucket = await runtime.getR2Bucket("SNAPSHOTS")
    const data = '{"title":"Park"}\n'
    await bucket.put(`neighborhood/${snapshot}/amenities.ndjson`, data)
    const url = `https://internal/v1/amenities/${snapshot}.ndjson`
    expect((await runtime.dispatchFetch(url)).status).toBe(403)
    const file = await runtime.dispatchFetch(url, { headers: { "X-Yurr-Staging-Key": key } })
    expect(file.status).toBe(200)
    expect(file.headers.get("Cache-Control")).toBe("private, no-store")
    expect(file.headers.get("Link")).toContain("odbl")
    expect(await file.text()).toBe(data)
    const part = `map/${snapshot}/0`
    await bucket.put(part, "PMTiles-archive")
    const vectorUrl = `https://internal/v1/${part}`
    expect((await runtime.dispatchFetch(vectorUrl)).status).toBe(403)
    const range = await runtime.dispatchFetch(vectorUrl, {
      headers: { "X-Yurr-Staging-Key": key, Range: "bytes=1-3" },
    })
    expect(range.status).toBe(206)
    expect(range.headers.get("Content-Range")).toBe("bytes 1-3/15")
    expect(range.headers.get("Cache-Control")).toBe("private, no-store")
    expect(await range.text()).toBe("MTi")
    expect(
      (await runtime.dispatchFetch(vectorUrl, { headers: { "X-Yurr-Staging-Key": key } })).status,
    ).toBe(416)
    for (const path of ["/", "/explorer.js", "/health"]) {
      const url = `https://internal${path}`
      expect((await runtime.dispatchFetch(url)).status).toBe(403)
      const allowed = await runtime.dispatchFetch(url, { headers: { "X-Yurr-Staging-Key": key } })
      expect(allowed.status).toBe(200)
      expect(allowed.headers.get("Cache-Control")).toBe("private, no-store")
      await allowed.body?.cancel()
    }
  } finally {
    await runtime.dispose()
  }
})

it("denies API, health, HTML and map assets before dispatch and fails closed on limiter failure", async () => {
  const key = randomBytes(32).toString("hex")
  const app = vi.fn(async (request: Request) => {
    expect(request.headers.has("X-Yurr-Staging-Key")).toBe(false)
    return new Response("ok")
  })
  const limit = vi.fn(async () => ({ success: true }))
  const env = {
    STAGING_KEY_SHA256: createHash("sha256").update(key).digest("hex"),
    API_LIMIT: { limit },
    ASSET_LIMIT: { limit },
    ASSETS: { fetch: app },
  }
  const run = (path: string, credential: string) =>
    handleStagingRequest(
      new Request(`https://internal${path}`, { headers: { "X-Yurr-Staging-Key": credential } }),
      env,
      app,
    )
  for (const path of ["/", "/nyc/land.bin", "/health", "/v1/investigations"]) {
    for (const credential of ["", "a".repeat(64)])
      expect((await run(path, credential)).status).toBe(403)
  }
  for (const path of ["/hpd-history/manifest.json", "/hpd-history/17.bin"])
    expect((await run(path, key)).status).toBe(404)
  expect(app).not.toHaveBeenCalled()
  expect(limit).not.toHaveBeenCalled()
  expect((await run("/", key)).headers.get("Cache-Control")).toBe("private, no-store")
  expect((await run("/health", key)).status).toBe(200)
  limit.mockResolvedValueOnce({ success: false })
  expect((await run("/v1/distance", key)).status).toBe(429)
  limit.mockRejectedValueOnce(new Error("unavailable"))
  expect((await run("/", key)).status).toBe(503)
  expect(app).toHaveBeenCalledTimes(2)
})

it("round trips persisted Miniflare D1, large Unicode cells and private R2 data", async () => {
  const root = mkdtempSync(join(tmpdir(), "yurr-staging-"))
  const d1Persist = join(root, "d1")
  const runtime = createStagingRuntime(root)
  const schema = "CREATE TABLE fixture (id INTEGER PRIMARY KEY, payload TEXT)"
  const payload = "A';DROP TABLE fixture; -- 🏙".repeat(8500)
  try {
    try {
      const bucket = await runtime.getR2Bucket("SNAPSHOTS")
      await bucket.put("test/source.csv", "city")
      const objects = await exportStagingArchive(runtime, root)
      expect(readFileSync(join(root, "archive", objects[0]!.chunks[0]!), "utf8")).toBe("city")
      const db = await runtime.getD1Database("INSPECTIONS")
      await db.exec(schema)
      await db.prepare("INSERT INTO fixture VALUES (1,?), (2,?)").bind(payload, "O'Brien").run()
    } finally {
      await runtime.dispose()
    }
    const source = new DatabaseSync(stagingDatabasePath(d1Persist, "fixture"), { readOnly: true })
    const target = new DatabaseSync(":memory:")
    try {
      expect(stagingTables()).toContain("inspection_releases")
      const result = exportStagingTables(source, ["fixture"], root)
      expect(result.counts).toEqual({ fixture: 2 })
      target.exec(schema)
      for (const file of result.files) {
        const sql = readFileSync(join(root, file), "utf8")
        expect(
          sql
            .trim()
            .split("\n")
            .every((line) => Buffer.byteLength(line) < 100000),
        ).toBe(true)
        target.exec(sql)
        target.exec(sql)
      }
      expect(target.prepare("SELECT payload FROM fixture ORDER BY id").all()).toEqual([
        { payload },
        { payload: "O'Brien" },
      ])
    } finally {
      source.close()
      target.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
