import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect, Redacted } from "effect"

/** Disposable benchmark resources, independent of the application stack. */
export default Alchemy.Stack(
  "YurrSpatialProbe",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const secret = process.env.BENCH_SECRET
    if (!secret || secret.length < 32) throw new Error("Temporary BENCH_SECRET is required")
    const DATA = yield* Cloudflare.R2.Bucket("Fixtures", { forceDestroy: true })
    const INDEX = yield* Cloudflare.D1.Database("SpatialIndex")
    const api = yield* Cloudflare.Worker("Probe", {
      main: "./scripts/benchmarks/hosted-worker.ts",
      compatibility: { date: "2026-12-01" },
      env: { DATA, INDEX, BENCH_SECRET: Redacted.make(secret) },
    })
    return { url: api.url }
  }),
)
