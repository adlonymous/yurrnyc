import { createHash } from "node:crypto"
import { afterEach, expect, it, vi } from "vitest"
import { reconcileStaging } from "../scripts/staging-reconcile.ts"

const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const chunk = hash("original")
const snapshot = hash("amenities")
const amenitiesKey = `neighborhood/${snapshot}/amenities.ndjson`
const manifest = JSON.stringify({
  build: hash("build"),
  counts: { fixture: 4 },
  sql: [{ name: "rows-00000.sql", sha256: hash("sql") }],
  objects: [{ key: amenitiesKey, sha256: chunk, chunks: [chunk] }],
})
const release = hash(manifest)
const input = { account: "1".repeat(32), database: "2".repeat(36), bucket: "fixture", release }

vi.mock("node:fs", () => ({
  readFileSync: (path: string) =>
    Buffer.from(path.endsWith("manifest.json") ? manifest : "original"),
}))
vi.mock("../scripts/staging-export.ts", () => ({
  stagingRoot: "fixture",
  stagingTables: () => ["fixture"],
  stagingBuildDigest: async () => hash("build"),
  stagingDigest: async (path: string) => (path.endsWith("manifest.json") ? release : hash("sql")),
}))

function simulateStaging(fault = "") {
  const writes: string[] = []
  vi.stubEnv("STAGING_RELEASE", release)
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", input.account)
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "fixture")
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    expect(options.redirect).toBe("error")
    if (url.endsWith("domains/managed"))
      return Response.json({ success: true, result: { enabled: fault === "public" } })
    if (url.endsWith("domains/custom"))
      return Response.json({ success: true, result: { domains: fault === "domain" ? [{}] : [] } })
    if (url.endsWith("/query"))
      return Response.json({
        success: true,
        result: [
          {
            results: [
              {
                n: fault === "count" ? 5 : 4,
                snapshot,
                digest: fault === "amenities" ? "changed" : chunk,
              },
            ],
          },
        ],
      })
    const key = url.split("/objects/")[1]!
    if (options.method === "PUT") {
      writes.push(key)
      return Response.json({ success: true })
    }
    return new Response(
      key === "manifest.json" ? manifest : fault === "content" ? "tampered" : "original",
    )
  })
  return writes
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(["public", "domain", "count", "amenities"])(
  "blocks archive writes for %s drift",
  async (fault) => {
    const writes = simulateStaging(fault)
    await expect(reconcileStaging(input)).rejects.toThrow()
    expect(writes).toEqual([])
  },
)

it("withholds the manifest on corrupt R2 readback", async () => {
  const writes = simulateStaging("content")
  await expect(reconcileStaging(input)).rejects.toThrow("readback failed")
  expect(writes).toEqual([`chunks/${chunk}`])
})

it("publishes the reviewed manifest only after verified chunk writes", async () => {
  const writes = simulateStaging()
  expect(await reconcileStaging(input)).toBe(release)
  expect(writes).toEqual([`chunks/${chunk}`, amenitiesKey, "manifest.json"])
})
