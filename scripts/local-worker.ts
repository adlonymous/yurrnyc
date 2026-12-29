import { convertV4MiniflareOptions, Miniflare } from "miniflare"

/** Run the release bundle in workerd, with an ephemeral port for integration tests. */
export function createLocalWorker(port = 0) {
  return new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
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
  )
}
