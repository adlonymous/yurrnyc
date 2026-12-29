import { build } from "esbuild"
import { readFileSync } from "node:fs"
import { searchCitySdk } from "./city-sdk.ts"

/** Embed only verified table metadata; never ship SQLite or host credentials. */
export async function buildCityWorker(
  namespace: string,
  tables: unknown[],
  catalog = searchCitySdk("", true),
) {
  if (
    !/^city_v1_[0-9a-f]{24}$/.test(namespace) ||
    !catalog.tables.length ||
    JSON.stringify(tables) !==
      JSON.stringify(
        catalog.tables
          .map(({ name, fields, release }) => ({ name, fields, release }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
  )
    throw new Error("Basin manifest must match installed city index")
  const result = await build({
    entryPoints: ["scripts/city-worker.mjs"],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2023",
    minify: true,
    external: ["cloudflare:workers"],
    write: false,
    plugins: [
      {
        name: "catalog",
        setup(builder) {
          builder.onResolve({ filter: /^city:catalog$/ }, () => ({
            path: "catalog",
            namespace: "city",
          }))
          builder.onLoad({ filter: /.*/, namespace: "city" }, () => ({
            loader: "json",
            contents: JSON.stringify({
              ...catalog,
              namespace,
              usage:
                "Use nyc.query for Basin analytics. Radius searches allow 1000 bounding box candidates. Pass nextArguments unchanged for more evidence.",
            }),
          }))
        },
      },
    ],
  })
  return result.outputFiles[0]!.text
}
if (import.meta.main) {
  const manifest = JSON.parse(readFileSync(".alchemy/city-basin.json", "utf8"))
  process.stdout.write(await buildCityWorker(manifest.namespace, manifest.tables))
}
