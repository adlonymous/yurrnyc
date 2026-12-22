import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect, Redacted } from "effect"

/** Separate state and storage for the disposable citywide D1 benchmark. */
export default Alchemy.Stack(
  "YurrCityProbe",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const secret = process.env.BENCH_SECRET
    if (!secret || secret.length < 32) throw new Error("Temporary BENCH_SECRET is required")
    const INDEX = yield* Cloudflare.D1.Database("CityIndex")
    const api = yield* Cloudflare.Worker("Probe", {
      main: "./scripts/benchmarks/city-worker.ts",
      compatibility: { date: "2026-12-01" },
      env: { INDEX, BENCH_SECRET: Redacted.make(secret) },
    })
    return { url: api.url }
  }),
)
