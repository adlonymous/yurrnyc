import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

/** Probe Iceberg catalog availability independently from the serving benchmark. */
export default Alchemy.Stack(
  "YurrBasinProbe",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.Bucket("Warehouse", { forceDestroy: true })
    yield* Cloudflare.Basin.Catalog("Catalog", { bucket })
    return { bucket: bucket.bucketName }
  }),
)
