import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

import { readStagingManifest, reconcileStaging } from "./scripts/staging-reconcile.ts"

const Reconcile = Alchemy.Action(
  "ReconcileStaging",
  (input: Parameters<typeof reconcileStaging>[0]) => Effect.promise(() => reconcileStaging(input)),
)

/** Dedicated local state avoids provisioning or upgrading any account-wide state store. */
export default Alchemy.Stack(
  "YurrNYCPrivate",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    const verifier = process.env.STAGING_KEY_SHA256
    if (
      !/^staging-[a-f0-9]{16}$/.test(stage) ||
      !verifier ||
      !/^[a-f0-9]{64}$/.test(verifier) ||
      !process.env.CLOUDFLARE_API_TOKEN ||
      !process.env.CLOUDFLARE_ACCOUNT_ID ||
      process.env.CLOUDFLARE_ACCOUNT_ID !== process.env.STAGING_ACCOUNT_ID
    )
      throw new Error("Private staging requires a reviewed release, account and gateway verifier")
    const { release, importFiles } = yield* Effect.promise(() => readStagingManifest(stage))
    const INSPECTIONS = yield* Cloudflare.D1.Database("Inspections", {
      migrations: "./apps/api/migrations",
      primaryLocationHint: "enam",
      importFiles,
    })
    const SNAPSHOTS = yield* Cloudflare.R2.Bucket("Snapshots", { publicAccess: false, domains: [] })
    const verified = yield* Reconcile({
      account: INSPECTIONS.accountId,
      database: INSPECTIONS.databaseId,
      bucket: SNAPSHOTS.bucketName,
      release,
    })
    const api = yield* Cloudflare.Worker("Api", {
      workersDev: { enabled: false, previewsEnabled: false },
      env: {
        INSPECTIONS,
        SNAPSHOTS,
        STAGING_RELEASE: verified,
        STAGING_KEY_SHA256: verifier,
        API_LIMIT: Cloudflare.RateLimit("API_LIMIT", {
          namespaceId: 928731501,
          simple: { limit: 120, period: 60 },
        }),
        ASSET_LIMIT: Cloudflare.RateLimit("ASSET_LIMIT", {
          namespaceId: 928731502,
          simple: { limit: 1200, period: 60 },
        }),
      },
      limits: { cpuMs: 200 },
      observability: {
        enabled: true,
        logs: { enabled: true, invocationLogs: false, headSamplingRate: 0.1 },
        traces: { enabled: false },
      },
      assets: { directory: "./apps/api/dist/public", runWorkerFirst: true },
      main: "./scripts/staging-worker.mjs",
      compatibility: { date: "2026-12-01" },
    })
    return { service: api.workerName, release: verified }
  }),
)
