import type { RateLimit } from "@cloudflare/workers-types"

type GateBindings = {
  STAGING_KEY_SHA256: string
  API_LIMIT: RateLimit
  ASSET_LIMIT: RateLimit
  ASSETS: { fetch(request: Request): Promise<Response> }
}

/** Only a trusted private gateway may supply the random 256-bit service credential. */
export async function handleStagingRequest(
  request: Request,
  env: GateBindings,
  app: (request: Request) => Promise<Response>,
) {
  const deny = (status: number) => {
    console.warn(JSON.stringify({ event: "staging_denied", status }))
    return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } })
  }
  try {
    const key = request.headers.get("X-Yurr-Staging-Key")
    if (!key || !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(env.STAGING_KEY_SHA256))
      return deny(403)
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)),
    )
    const expected = env.STAGING_KEY_SHA256
    let difference = 0
    for (const [index, byte] of digest.entries())
      difference |= byte ^ parseInt(expected.slice(index * 2, index * 2 + 2), 16)
    if (difference !== 0) return deny(403)
    const path = new URL(request.url).pathname
    if (path.startsWith("/hpd-history/")) return deny(404)
    const api = path === "/health" || path.startsWith("/v1/")
    const limit = api && !path.startsWith("/v1/map/") ? env.API_LIMIT : env.ASSET_LIMIT
    if (!(await limit.limit({ key: "private-staging" })).success) return deny(429)
    if (request.method === "POST") {
      const length = Number(request.headers.get("content-length") ?? NaN)
      if (!Number.isSafeInteger(length) || length < 0 || length > 65536) return deny(413)
    } else if (!["GET", "HEAD"].includes(request.method)) return deny(405)
    const clean = new Request(request)
    for (const header of [
      "X-Yurr-Staging-Key",
      "Cookie",
      "Authorization",
      "Cf-Access-Jwt-Assertion",
      "Cf-Access-Client-Secret",
    ])
      clean.headers.delete(header)
    const result = api ? await app(clean) : await env.ASSETS.fetch(clean)
    const response = new Response(result.body, result)
    response.headers.set("Cache-Control", "private, no-store")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
    response.headers.set("Referrer-Policy", "no-referrer")
    console.log(JSON.stringify({ event: "staging_request", api, status: response.status }))
    return response
  } catch {
    console.error(JSON.stringify({ event: "staging_failure" }))
    return deny(503)
  }
}
