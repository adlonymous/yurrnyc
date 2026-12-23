import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const origin = "https://yurrnyc-staging.adlonymous.workers.dev"
const login = "https://adlonymous.cloudflareaccess.com"

/** Verify signed-out denial without following Access redirects or exposing their session parameters. */
export async function checkStagingAccess(digest: string, send = fetch) {
  assert.match(digest, /^[a-f0-9]{64}$/)
  const probes: [string, RequestInit][] = [
    ["/?map=vector", {}],
    ["/health", {}],
    ["/nyc/vector.json", {}],
    [`/v1/map/${digest}/0`, { headers: { Range: "bytes=0-127" } }],
    ["/v1/investigations", { method: "POST", body: "{}" }],
  ]
  await Promise.all(
    probes.flatMap(([path, init]) =>
      [false, true].map(async (forged) => {
        const headers = new Headers(init.headers)
        if (forged) {
          headers.set("X-Yurr-Staging-Key", "0".repeat(64))
          headers.set("Cf-Access-Jwt-Assertion", "invalid")
        }
        const response = await send(origin + path, {
          ...init,
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
        })
        await response.body?.cancel()
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const target = new URL(response.headers.get("location") ?? "", origin)
          assert.equal(target.origin, login, "Unexpected staging authentication destination")
          assert(
            target.pathname.startsWith("/cdn-cgi/access/login/"),
            "Missing Access login redirect",
          )
        } else {
          assert(
            path !== "/?map=vector" || forged,
            "Expected Cloudflare Access login at the staging root",
          )
          assert(
            [401, 403].includes(response.status),
            `Unexpected staging status ${response.status} on ${path}`,
          )
        }
      }),
    ),
  )
}

if (import.meta.main) {
  const manifest = JSON.parse(readFileSync("apps/api/dist/public/nyc/vector.json", "utf8"))
  await checkStagingAccess(manifest.sha256)
  console.log("Staging Access login and signed-out denials verified. Owner session still required.")
}
