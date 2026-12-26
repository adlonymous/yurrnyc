import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"
import { readFileSync } from "node:fs"

const host = "yurrnyc.kernux.org"
const account = "7515725254c44501c3418a15b34a2c98"

export default Alchemy.Stack(
  "YurrNYCProduction",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    const publish = process.env.PUBLIC_HOST
    if (
      stage !== "production" ||
      process.env.CLOUDFLARE_ACCOUNT_ID !== account ||
      (publish && publish !== host)
    )
      throw new Error("Unexpected production target")
    const release = process.env.PRODUCTION_RELEASE
    if (!release || !/^[0-9a-f]{64}$/.test(release)) throw new Error("Missing production release")
    for (const kind of publish ? ["records", "maps"] : ["maps"]) {
      if (
        readFileSync(`.alchemy/private-staging-local/verified-production-${kind}`, "utf8") !==
        release
      )
        throw new Error(`Unverified production ${kind}`)
    }
    const assets = ".alchemy/production-dist/public"
    const archive = JSON.parse(readFileSync(`${assets}/hpd-history/manifest.json`, "utf8"))
    const worker = yield* Cloudflare.Worker("Explorer", {
      name: "yurrnyc-production",
      workersDev: { enabled: false, previewsEnabled: false },
      ...(publish ? { domain: { name: host, zoneId: "d27e098cb8c94f7dd0c7f90c0610b270" } } : {}),
      main: "./.alchemy/production-dist/public-worker.mjs",
      assets: { directory: assets, runWorkerFirst: true },
      compatibility: { date: "2026-12-01" },
      limits: { cpuMs: 200 },
      observability: { enabled: false },
      env: {
        INSPECTIONS: Cloudflare.D1.Database.lookup({
          databaseId: "47a82476-3e68-43bd-aaab-2e191934427b",
        }),
        SNAPSHOTS: Cloudflare.R2.Bucket.lookup({
          name: "yurrnycproductiondata-maps-production-qdfgmeyn3k3kdkrt",
        }),
        HPD_ARCHIVE_ID: String(archive.snapshotId),
        DATA_RELEASE: release,
        API_LIMIT: Cloudflare.RateLimit("API_LIMIT", {
          namespaceId: 928731503,
          simple: { limit: 120, period: 60 },
        }),
        MAP_LIMIT: Cloudflare.RateLimit("MAP_LIMIT", {
          namespaceId: 928731504,
          simple: { limit: 1800, period: 60 },
        }),
      },
    })
    return { service: worker.workerName, release }
  }),
)
