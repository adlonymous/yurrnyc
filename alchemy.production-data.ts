import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

export default Alchemy.Stack(
  "YurrNYCProductionData",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    if (
      stage !== "production" ||
      process.env.CLOUDFLARE_ACCOUNT_ID !== "7515725254c44501c3418a15b34a2c98"
    )
      throw new Error("Unexpected production account or stage")
    const database = yield* Cloudflare.D1.Database("Records", {
      migrations: "./apps/api/migrations",
      primaryLocationHint: "enam",
    })
    const maps = yield* Cloudflare.R2.Bucket("Maps", { publicAccess: false, domains: [] })
    return { database: database.databaseId, bucket: maps.bucketName }
  }),
)
