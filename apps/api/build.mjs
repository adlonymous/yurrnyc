import { build } from "esbuild"
import { copyFile } from "node:fs/promises"

const options = { bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true }
await Promise.all([
  build({ ...options, entryPoints: ["src/worker.ts"], outfile: "dist/worker.js" }),
  build({
    ...options,
    entryPoints: ["explorer/explorer.ts", "explorer/style.css"],
    outdir: "dist/public",
    loader: { ".png": "dataurl", ".woff2": "dataurl" },
  }),
])
await copyFile("explorer/index.html", "dist/public/index.html")
for (const dep of [
  "leaflet",
  "lucide",
  "@fontsource-variable/inter",
  "@fontsource-variable/space-grotesk",
]) {
  await copyFile(`node_modules/${dep}/LICENSE`, `dist/public/${dep.split("/").pop()}-license.txt`)
}
