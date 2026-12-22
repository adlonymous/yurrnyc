import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

/** Remote state allows CI to reconcile each stage across independent runners. */
export default Alchemy.Stack(
  "YurrNYC",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const INSPECTIONS = yield* Cloudflare.D1.Database("Inspections", {
      migrations: "./apps/api/migrations",
    })
    const SNAPSHOTS = yield* Cloudflare.R2.Bucket("Snapshots")
    const api = yield* Cloudflare.Worker("Api", {
      env: { INSPECTIONS },
      assets: "./apps/api/dist/public",
      main: "./apps/api/dist/worker.js",
      compatibility: { date: "2026-12-01" },
    })
    return { url: api.url, snapshotBucket: SNAPSHOTS.bucketName }
  }),
)
