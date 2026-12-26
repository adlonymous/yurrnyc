import api from "../.alchemy/production-dist/worker.js"

const host = "yurrnyc.kernux.org"
const reject = (status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } })

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.host !== host || url.protocol !== "https:") return reject(403)
    const path = url.pathname
    // HPD archive shards are internal ASSETS reads, never browser downloads.
    if (!/^\/[a-zA-Z0-9_./-]*$/.test(path) || path.includes("//") || /^\/hpd-history/i.test(path))
      return reject(404)
    const map = path.startsWith("/v1/map/")
    const endpoint = path.startsWith("/v1/") || path === "/health"
    if (
      endpoint &&
      !map &&
      ![
        "/v1/addresses",
        "/v1/neighborhood",
        "/v1/investigations",
        "/v1/properties",
        "/v1/distance",
        "/health",
      ].includes(path)
    )
      return reject(404)
    const key = request.headers.get("CF-Connecting-IP") || "unknown"
    const limit = endpoint && !map ? env.API_LIMIT : env.MAP_LIMIT
    if (!(await limit.limit({ key })).success) return reject(429)
    if (request.method === "POST") {
      if (!endpoint || map) return reject(405)
      const length = Number(request.headers.get("Content-Length") ?? NaN)
      if (!Number.isSafeInteger(length) || length < 0 || length > 65536) return reject(413)
      if (path === "/v1/neighborhood") {
        const body = await request
          .clone()
          .json()
          .catch(() => null)
        if (!body || body.layer === "amenities") return reject(400)
      }
    } else if (!["HEAD", "GET"].includes(request.method)) return reject(405)
    const result = endpoint ? await api.fetch(request, env, ctx) : await env.ASSETS.fetch(request)
    const response = new Response(result.body, result)
    response.headers.set("X-Content-Type-Options", "nosniff")
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("X-Frame-Options", "DENY")
    if (!map || path === "/v1/map/citi-bike")
      response.headers.set("Cache-Control", endpoint ? "private, no-store" : "no-cache")
    return response
  },
}
