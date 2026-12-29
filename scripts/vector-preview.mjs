import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { importVectorMap } from "./import-vector-map.ts"
import { importNycAddresses } from "./address-import.ts"

// Use a disposable copy of the local citywide runtime, never the reviewed candidate.
const root = process.env.VECTOR_PREVIEW_RUNTIME
if (!root)
  throw new Error("VECTOR_PREVIEW_RUNTIME must point to a private copy of the local runtime")
const runtime = new Miniflare({
  ...convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: Number(process.env.PORT ?? 8793),
    modules: true,
    assets: {
      binding: "ASSETS",
      directory: "apps/api/dist/public",
      routerConfig: { has_user_worker: true },
    },
    d1Databases: ["INSPECTIONS"],
    r2Buckets: ["SNAPSHOTS"],
    scriptPath: "apps/api/dist/worker.js",
    compatibilityDate: "2026-12-01",
  }),
  resourcePersistencePath: root,
})
try {
  await importVectorMap(runtime)
  if (process.env.NYC_ADDRESS_DIR)
    console.log(
      "Published addresses",
      await importNycAddresses(runtime, process.env.NYC_ADDRESS_DIR),
    )
  console.log(new URL("/?map=vector", await runtime.ready).href)
} catch (error) {
  await runtime.dispose()
  throw error
}
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => runtime.dispose())
