import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** Only the public variant prepared alongside a staging release can be promoted. */
export const stagedPublicRoot = ".alchemy/staging-public"
const origin = "yurrnycprivate-api-staging-5d7j5k35hkqo45rm4upogbfnjnc"
const digest = /^[a-f0-9]{64}$/

/** Cover the entry Worker and every static asset, including names and additions. */
export function publicBundleDigest(root = stagedPublicRoot) {
  const hash = createHash("sha256")
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).sort()
  for (const required of [
    "public-worker.mjs",
    "public/index.html",
    "public/explorer.js",
    "worker.js",
  ])
    if (!files.includes(required)) throw new Error(`Missing public release file: ${required}`)
  for (const name of files) {
    const path = join(root, name)
    const stat = lstatSync(path)
    if (stat.isDirectory()) continue
    if (!stat.isFile() || stat.size > 25 * 1024 * 1024)
      throw new Error("Invalid public release file")
    hash.update(
      JSON.stringify([name, createHash("sha256").update(readFileSync(path)).digest("hex")]),
    )
  }
  return hash.digest("hex")
}

/** Pin the data independently because the production D1 and R2 copy is versioned separately. */
export function stagingPromotionBindings() {
  const { counts, sql, objects } = JSON.parse(
    readFileSync(".alchemy/private-candidate/manifest.json", "utf8"),
  )
  for (const file of [
    "worker.js",
    "public/explorer.js",
    "public/style.css",
    "public/vector-map.js",
  ]) {
    if (
      !readFileSync(join("apps/api/dist", file)).equals(readFileSync(join(stagedPublicRoot, file)))
    )
      throw new Error(`Public candidate differs from staging: ${file}`)
  }
  const bundle = publicBundleDigest()
  if (readFileSync("apps/api/dist/promotion.sha256", "utf8") !== bundle)
    throw new Error("Public bundle changed after staging preparation")
  return {
    STAGED_PUBLIC_SHA256: bundle,
    STAGED_DATA_SHA256: createHash("sha256")
      .update(JSON.stringify({ counts, sql, objects }))
      .digest("hex"),
  }
}

/** Read the active staging version from Cloudflare, never from local deployment state. */
export async function requireStagingPromotion(
  account: string,
  release: string | undefined,
  token: string | undefined,
  send = fetch,
  root = stagedPublicRoot,
) {
  if (!release || !digest.test(release) || !token)
    throw new Error("Production requires PROMOTE_STAGING_RELEASE and Cloudflare access")
  async function read(path: string) {
    const response = await send(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${origin}/${path}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      },
    )
    if (!response.ok) throw new Error(`Cannot verify active staging deployment: ${response.status}`)
    const data = await response.json()
    if (data.success !== true) throw new Error("Staging deployment lookup failed")
    return data.result
  }
  const versions = (await read("deployments")).deployments?.[0]?.versions
  if (
    versions?.length !== 1 ||
    versions[0].percentage !== 100 ||
    !/^[0-9a-f-]{36}$/.test(versions[0].version_id)
  )
    throw new Error("Staging must serve one active version")
  const version = await read(`versions/${versions[0].version_id}`)
  const bindings = Object.fromEntries(
    version.resources.bindings
      .filter((b: { type: string }) => b.type === "plain_text")
      .map((b: { name: string; text: string }) => [b.name, b.text]),
  )
  if (bindings.STAGING_RELEASE !== release)
    throw new Error("Only the currently deployed staging release can be promoted")
  if (
    bindings.STAGED_DATA_SHA256 !==
    "eaf1ad433b5408b41cbc4473a8617b59d62b5634c3aa08c6203dbad75e1e4037"
  )
    throw new Error("Staging data does not match verified production storage")
  if (!bindings.STAGED_PUBLIC_SHA256 || publicBundleDigest(root) !== bindings.STAGED_PUBLIC_SHA256)
    throw new Error("Public bundle does not match the active staging release")
  return release
}
