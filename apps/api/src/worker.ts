import { Effect, Schema } from "effect"
import { DistanceRequest, distanceMeters } from "@yurrnyc/geospatial"

const decodeRequest = Schema.decodeUnknownEffect(DistanceRequest)

function handleRequest(request: Request) {
  return Effect.gen(function* () {
    const path = new URL(request.url).pathname
    if (path === "/health") {
      return request.method === "GET"
        ? Response.json({ service: "yurrnyc", status: "ok" })
        : new Response(null, { status: 405, headers: { Allow: "GET" } })
    }
    if (path !== "/v1/distance") return new Response(null, { status: 404 })
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } })
    }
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
  fetch(request: Request) {
    return Effect.runPromise(handleRequest(request))
  },
}
