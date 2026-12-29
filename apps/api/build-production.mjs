import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { build } from "esbuild"
import { publicBundleDigest } from "../../scripts/staging-promotion.ts"

// Start from the reviewed release, leaving the private preview and snapshots intact.
const source = process.env.RELEASE_DIST
if (!source) throw new Error("Set RELEASE_DIST to the verified release bundle")
const out = ".alchemy/staging-public"
const assets = `${out}/public`
await mkdir(out, { recursive: true })
await rm(assets, { recursive: true, force: true })
await cp(resolve(source, "public"), assets, {
  recursive: true,
  filter: (path) => !/\/(?:zillow-(market|zcta)\.bin|mta-station\.svg|amenities)$/.test(path),
})
await cp(resolve(source, "worker.js"), `${out}/worker.js`)
await cp("apps/api/explorer/public-station.svg", `${assets}/mta-station.svg`)
const index = `${assets}/nyc/layers/index.json`
const layers = JSON.parse(await readFile(index, "utf8"))
delete layers.amenities
await writeFile(index, JSON.stringify(layers))
const html = await readFile(`${assets}/index.html`, "utf8")
await writeFile(
  `${assets}/index.html`,
  html.replace('<html lang="en">', '<html lang="en" data-public-release>'),
)
await cp(`${assets}/index.html`, `${assets}/map.html`)
await cp(`${assets}/index.html`, `${assets}/development.html`)
await build({
  entryPoints: ["scripts/production-worker.mjs"],
  outfile: `${out}/public-worker.mjs`,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
})
// Pin the public variant inside the private staging manifest, outside web assets.
await writeFile(resolve(source, "promotion.sha256"), publicBundleDigest(out))
