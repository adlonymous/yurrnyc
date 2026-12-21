import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

/** Remote state allows CI to reconcile each stage across independent runners. */
export default Alchemy.Stack(
  "YurrNYC",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const api = yield* Cloudflare.Worker("Api", {
      main: "./apps/api/dist/worker.js",
      compatibility: { date: "2026-12-01" },
    })
    return { url: api.url }
  }),
)
