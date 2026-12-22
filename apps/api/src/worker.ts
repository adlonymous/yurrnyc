import { Effect, Schema } from "effect"
import type { D1Database } from "@cloudflare/workers-types"
import { handleInvestigation } from "./investigations"
import { DistanceRequest, distanceMeters } from "@yurrnyc/geospatial"

const decodeRequest = Schema.decodeUnknownEffect(DistanceRequest)

function handleRequest(request: Request, env: { INSPECTIONS: D1Database }) {
  return Effect.gen(function* () {
    const path = new URL(request.url).pathname
    if (path === "/health") {
      return request.method === "GET"
        ? Response.json({ service: "yurrnyc", status: "ok" })
        : new Response(null, { status: 405, headers: { Allow: "GET" } })
    }
    if (path !== "/v1/distance" && path !== "/v1/investigations")
      return new Response(null, { status: 404 })
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } })
    }
    if (path === "/v1/investigations") return yield* handleInvestigation(request, env.INSPECTIONS)
    const data = yield* Effect.tryPromise(() => request.json()).pipe(Effect.flatMap(decodeRequest))
    return Response.json({ meters: distanceMeters(data), model: "WGS84" })
  }).pipe(
    Effect.catch(() =>
      Effect.succeed(Response.json({ error: "Invalid distance request" }, { status: 400 })),
    ),
  )
}

/** Only the HTTP boundary runs the Effect program. */
export default {
  fetch(request: Request, env: { INSPECTIONS: D1Database }) {
    return Effect.runPromise(handleRequest(request, env))
  },
}
