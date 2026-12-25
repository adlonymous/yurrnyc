import { build } from "esbuild"
import { copyFile } from "node:fs/promises"

const options = { bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true }
await Promise.all([
  build({ ...options, entryPoints: ["src/worker.ts"], outfile: "dist/worker.js" }),
  build({
    ...options,
    entryPoints: ["explorer/rent-worker.ts"],
    outfile: "dist/public/rent-worker.js",
  }),
  build({
    ...options,
    entryPoints: ["explorer/vector-map.ts"],
    outfile: "dist/public/vector-map.js",
    legalComments: "eof",
  }),
  build({
    ...options,
    entryPoints: ["explorer/explorer.ts", "explorer/style.css"],
    outdir: "dist/public",
    external: ["./vector-map.js", "/nyc/overview.png"],
    loader: { ".png": "dataurl", ".woff2": "dataurl" },
  }),
])
await copyFile("explorer/index.html", "dist/public/index.html")
await copyFile("explorer/nyc-nta-2020.bin", "dist/public/nyc-nta-2020.bin")
await copyFile("node_modules/maplibre-gl/LICENSE.txt", "dist/public/maplibre-license.txt")
for (const dep of ["leaflet", "lucide", "@fontsource-variable/archivo"]) {
  await copyFile(`node_modules/${dep}/LICENSE`, `dist/public/${dep.split("/").pop()}-license.txt`)
}
