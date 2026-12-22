import type { D1Database, R2Bucket } from "@cloudflare/workers-types"
import spatial from "./spatial-worker"

type Bindings = { DATA: R2Bucket; INDEX: D1Database; BENCH_SECRET: string }

/** Private, short-lived harness. Only fixed schema operations are supported. */
export default {
  async fetch(request: Request, env: Bindings) {
    if (
      request.method !== "POST" ||
      !env.BENCH_SECRET ||
      request.headers.get("authorization") !== `Bearer ${env.BENCH_SECRET}`
    ) {
      return new Response(null, { status: 404 })
    }
    const path = new URL(request.url).pathname
    if (path === "/query") return spatial.fetch(request, env)
    if (path === "/init") {
      await env.INDEX.exec("CREATE TABLE events (bin TEXT, id TEXT, latitude REAL, longitude REAL)")
    } else if (path === "/index") {
      await env.INDEX.exec("CREATE INDEX bounds ON events(bin,latitude,longitude,id)")
    } else if (path === "/rows") {
      const { bin, rows } = (await request.json()) as {
        bin: string
        rows: { id: string; latitude: number; longitude: number }[]
      }
      const statements = []
      for (let i = 0; i < rows.length; i += 25) {
        const chunk = rows.slice(i, i + 25)
        statements.push(
          env.INDEX.prepare(
            `INSERT INTO events VALUES ${chunk.map(() => "(?,?,?,?)").join(",")}`,
          ).bind(...chunk.flatMap((r) => [bin, r.id, r.latitude, r.longitude])),
        )
      }
      await env.INDEX.batch(statements)
    } else if (path === "/objects") {
      const objects = (await request.json()) as [string, string][]
      await Promise.all(objects.map(([key, value]) => env.DATA.put(key, value)))
    } else return new Response(null, { status: 404 })
    return Response.json({ ok: true })
  },
}
