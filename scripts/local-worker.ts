import { convertV4MiniflareOptions, Miniflare } from "miniflare"

/** Run the release bundle in workerd, with an ephemeral port for integration tests. */
export function createLocalWorker(port = 0) {
  return new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
      modules: true,
      scriptPath: "apps/api/dist/worker.js",
      compatibilityDate: "2026-12-01",
    }),
  )
}
