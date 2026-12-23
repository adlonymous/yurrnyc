import { createRemoteJWKSet, jwtVerify } from "jose"

const issuer = "https://adlonymous.cloudflareaccess.com"
const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer))
const denied = () =>
  new Response(null, { status: 403, headers: { "Cache-Control": "private, no-store" } })

// Verify the signed Access assertion even if the edge application is detached.
export async function forwardStagingRequest(request, env, jwks = keys) {
  const url = new URL(request.url)
  const token = request.headers.get("Cf-Access-Jwt-Assertion")
  if (
    !token ||
    url.host !== env.HOST ||
    url.protocol !== "https:" ||
    !env.AUDIENCE ||
    !env.SERVICE_KEY
  )
    return denied()
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: env.AUDIENCE,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "email", "sub"],
    })
    if (typeof payload.email !== "string" || payload.type !== "app") return denied()
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(payload.email.toLowerCase()),
    )
    const owner = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join(
      "",
    )
    if (owner !== env.OWNER) return denied()
  } catch {
    return denied()
  }
  const headers = new Headers({ "X-Yurr-Staging-Key": env.SERVICE_KEY })
  for (const key of ["content-type", "content-length", "range", "accept"]) {
    const value = request.headers.get(key)
    if (value) headers.set(key, value)
  }
  return env.ORIGIN.fetch(new Request(request, { headers, redirect: "manual" }))
}

export default { fetch: (request, env) => forwardStagingRequest(request, env) }
