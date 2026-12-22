import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { stagingBuildDigest, stagingDigest, stagingRoot, stagingTables } from "./staging-export.ts"

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const schema = z.strictObject({
  build: digest,
  counts: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.int().nonnegative()),
  sql: z
    .array(z.strictObject({ name: z.string().regex(/^rows-\d{5}\.sql$/), sha256: digest }))
    .min(1)
    .max(500),
  objects: z
    .array(z.strictObject({ key: z.string(), sha256: digest, chunks: z.array(digest).min(1) }))
    .min(1)
    .max(450),
})
const manifestPath = join(stagingRoot, "manifest.json")

/** Shared local restore and hosted D1 check for the downloadable ODbL snapshot. */
export const stagingAmenitiesQuery =
  "SELECT snapshot,json_extract(manifest,'$.sha256') AS digest FROM neighborhood_releases WHERE layer='amenities' ORDER BY revision DESC LIMIT 1"

/** Fail before creating resources unless the exact local release has been approved. */
export async function readStagingManifest(stage: string) {
  const release = await stagingDigest(manifestPath)
  if (stage !== `staging-${release.slice(0, 16)}` || release !== process.env.STAGING_RELEASE)
    throw new Error("Private staging release mismatch")
  const manifest = schema.parse(JSON.parse(readFileSync(manifestPath, "utf8")))
  if ((await stagingBuildDigest()) !== manifest.build)
    throw new Error("Staging build changed after preparation")
  if (Object.keys(manifest.counts).join() !== stagingTables().join())
    throw new Error("Staging schema drift")
  const importFiles = []
  for (const file of manifest.sql) {
    const path = join(stagingRoot, file.name)
    if ((await stagingDigest(path)) !== file.sha256) throw new Error("Staging SQL digest mismatch")
    importFiles.push(path)
  }
  const amenities = manifest.objects.filter(({ key }) =>
    /^neighborhood\/[a-f0-9]{64}\/amenities\.ndjson$/.test(key),
  )
  const object = amenities[0]
  if (
    amenities.length !== 1 ||
    !object ||
    object.chunks.length !== 1 ||
    object.chunks[0] !== object.sha256
  )
    throw new Error("Expected one amenities download within the 64 MiB staging budget")
  return { release, manifest, importFiles, amenities: object }
}

/** Alchemy action: compare D1 counts and verify every private R2 write before Worker creation. */
export async function reconcileStaging(input: {
  account: string
  bucket: string
  database: string
  release: string
}) {
  const { account, bucket, database, release } = input
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (
    !token ||
    account !== process.env.CLOUDFLARE_ACCOUNT_ID ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !/^[a-z0-9-]+$/.test(bucket) ||
    !/^[a-f0-9-]{36}$/.test(database)
  )
    throw new Error("Unexpected staging resource identity")
  const { manifest, amenities } = await readStagingManifest(`staging-${release.slice(0, 16)}`)
  async function request(path: string, method = "GET", body?: string | Uint8Array<ArrayBuffer>) {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
      {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(180000),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": method === "POST" ? "application/json" : "application/octet-stream",
        },
        body: body ?? null,
      },
    )
    if (!response.ok) throw new Error(`Staging reconciliation HTTP ${response.status}`)
    return response
  }
  const base = `r2/buckets/${bucket}`
  const managed = await (await request(`${base}/domains/managed`)).json()
  const custom = await (await request(`${base}/domains/custom`)).json()
  if (
    managed.success !== true ||
    managed.result?.enabled !== false ||
    custom.success !== true ||
    custom.result?.domains?.length !== 0
  )
    throw new Error("Cannot confirm staging R2 privacy")
  for (const [table, expected] of Object.entries(manifest.counts)) {
    const query = await (
      await request(
        `d1/database/${database}/query`,
        "POST",
        JSON.stringify({ sql: `SELECT count(*) AS n FROM ${table}` }),
      )
    ).json()
    if (query.success !== true || query.result?.[0]?.results?.[0]?.n !== expected)
      throw new Error(`Staging D1 reconciliation failed: ${table}`)
  }
  const latest = await (
    await request(
      `d1/database/${database}/query`,
      "POST",
      JSON.stringify({
        sql: stagingAmenitiesQuery,
      }),
    )
  ).json()
  const row = latest.result?.[0]?.results?.[0]
  if (
    latest.success !== true ||
    row?.snapshot !== amenities.key.split("/")[1] ||
    row?.digest !== amenities.sha256
  )
    throw new Error("Staging amenities release differs from D1")
  async function upload(key: string, path: string, sha256: string) {
    const data = readFileSync(path)
    if (createHash("sha256").update(data).digest("hex") !== sha256)
      throw new Error("Staging source digest mismatch")
    const target = `${base}/objects/${key}`
    await (await request(target, "PUT", data)).arrayBuffer()
    const result = await request(target)
    if (
      createHash("sha256")
        .update(new Uint8Array(await result.arrayBuffer()))
        .digest("hex") !== sha256
    )
      throw new Error("Staging archive readback failed")
  }
  const chunks = new Set(manifest.objects.flatMap((item) => item.chunks))
  if (chunks.size > 450) throw new Error("Staging R2 request budget exceeded")
  for (const sha of chunks) await upload(`chunks/${sha}`, join(stagingRoot, "archive", sha), sha)
  for (const part of manifest.objects.filter((o) => /^map\/[a-f0-9]{64}\/\d{1,3}$/.test(o.key))) {
    if (part.chunks.length !== 1 || part.chunks[0] !== part.sha256)
      throw new Error("Invalid staging vector part")
    await upload(part.key, join(stagingRoot, "archive", part.sha256), part.sha256)
  }
  await upload(amenities.key, join(stagingRoot, "archive", amenities.sha256), amenities.sha256)
  await upload("manifest.json", manifestPath, release)
  return release
}
