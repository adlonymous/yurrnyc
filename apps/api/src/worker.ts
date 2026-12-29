import { Effect, Schema } from "effect"
import type { D1Database, R2Bucket } from "@cloudflare/workers-types"
import { handleInvestigation } from "./investigations"
import { searchAddresses } from "./address-search"
import { handleNeighborhood } from "./neighborhood"
import { handleProperties } from "./properties"
import { vectorRange } from "./vector-map"
import { tiltshiftTile } from "./tiltshift-tiles"
import { DistanceRequest, distanceMeters } from "@yurrnyc/geospatial"

const decodeRequest = Schema.decodeUnknownEffect(DistanceRequest)

type WorkerBindings = {
  INSPECTIONS: D1Database
  SNAPSHOTS?: R2Bucket
  HPD_ARCHIVE_ID?: string
  ASSETS?: { fetch(request: Request): Promise<Response> }
}
function handleRequest(request: Request, env: WorkerBindings) {
  return Effect.gen(function* () {
    const path = new URL(request.url).pathname
    if (path === "/v1/map/citi-bike") {
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } })
      return yield* Effect.tryPromise(async () => {
        const upstream = await fetch("https://gbfs.citibikenyc.com/gbfs/en/station_status.json", {
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        })
        if (!upstream.ok || !upstream.body) return new Response(null, { status: 503 })
        return new Response(upstream.body, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=60",
            "X-Content-Type-Options": "nosniff",
          },
        })
      }).pipe(Effect.catch(() => Effect.succeed(new Response(null, { status: 503 }))))
    }
    if (path.startsWith("/v1/map/3d/"))
      return yield* Effect.tryPromise(() => tiltshiftTile(request, env.ASSETS)).pipe(
        Effect.catch(() => Effect.succeed(new Response(null, { status: 503 }))),
      )
    const part = path.match(/^\/v1\/(map\/[a-f0-9]{64}\/\d{1,3})$/)?.[1]
    if (part)
      return yield* Effect.tryPromise(() => vectorRange(request, env.SNAPSHOTS, part)).pipe(
        Effect.catch(() => Effect.succeed(new Response(null, { status: 503 }))),
      )
    const release = path.match(/^\/v1\/amenities\/([a-f0-9]{64})\.ndjson$/)?.[1]
    if (release) {
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } })
      const file = yield* Effect.tryPromise(async () =>
        env.SNAPSHOTS?.get(`neighborhood/${release}/amenities.ndjson`),
      )
      if (!file) return new Response(null, { status: 404 })
      return new Response(file.body as unknown as ReadableStream, {
        headers: {
          "Content-Type": "application/x-ndjson",
          "Content-Disposition": `attachment; filename="amenities-${release}.ndjson"`,
          Link: '<https://opendatacommons.org/licenses/odbl/1-0/>; rel="license"',
        },
      })
    }
    if (path === "/v1/addresses") {
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } })
      return yield* Effect.tryPromise(() => searchAddresses(request, env.INSPECTIONS)).pipe(
        Effect.catch(() =>
          Effect.succeed(Response.json({ error: "Address index unavailable" }, { status: 503 })),
        ),
      )
    }
    if (path === "/health") {
      return request.method === "GET"
        ? Response.json({ service: "yurrnyc", status: "ok" })
        : new Response(null, { status: 405, headers: { Allow: "GET" } })
    }
    if (
      path !== "/v1/distance" &&
      path !== "/v1/investigations" &&
      path !== "/v1/neighborhood" &&
      path !== "/v1/properties"
    )
      return new Response(null, { status: 404 })
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } })
    }
    if (path === "/v1/investigations")
      return yield* handleInvestigation(
        request,
        env.INSPECTIONS,
        env.HPD_ARCHIVE_ID
          ? {
              id: env.HPD_ARCHIVE_ID,
              fetch: (path) =>
                env.ASSETS!.fetch(new Request(new URL(`/hpd-history/${path}`, request.url))),
            }
          : undefined,
      )
    if (path === "/v1/properties")
      return yield* Effect.tryPromise(() => handleProperties(request, env.INSPECTIONS)).pipe(
        Effect.catch(() =>
          Effect.succeed(Response.json({ error: "Property index unavailable" }, { status: 503 })),
        ),
      )
    if (path === "/v1/neighborhood")
      return yield* Effect.tryPromise(() => handleNeighborhood(request, env.INSPECTIONS)).pipe(
        Effect.catch(() =>
          Effect.succeed(
            Response.json({ error: "Neighborhood index unavailable" }, { status: 503 }),
          ),
        ),
      )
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
  fetch(request: Request, env: WorkerBindings) {
    return Effect.runPromise(handleRequest(request, env))
  },
}
