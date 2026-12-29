import { build } from "esbuild"
import { copyFile, readFile, rm } from "node:fs/promises"
import { resolve } from "node:path"

const options = { bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true }
await rm("dist/public/vector", { recursive: true, force: true })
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
    outdir: "dist/public",
    splitting: true,
    chunkNames: "vector/[name]-[hash]",
    // Scope the overview cache to Tiltshift. MapLibre and API fetches stay untouched.
    plugins: [
      {
        name: "tiltshift-overview",
        setup(builder) {
          builder.onLoad({ filter: /\/@tiltshift-maps\/sdk\/dist\/map\.js$/ }, async ({ path }) => {
            const sdk = await readFile(path, "utf8")
            // Tiltshift 0.1.1: separate the base ground from water at pitched
            // city zooms. The stock bias leaves triangles showing through rivers.
            const ground = "if(M.x<.5)gl_Position.z+=.0000017*gl_Position.w;"
            if (sdk.split(ground).length !== 2)
              throw new Error("Review Tiltshift ground depth bias after SDK update")
            let renderer = sdk.replace(ground, ground.replace(".0000017", ".00017"))
            // Tiltshift 0.1.1: feed one indexed color lookup into BuildingPaint.
            // Use its own geographic conversion, tint packing and mesh invalidation.
            // Public highlightArea creates a separate ground source for every lot.
            for (const [before, after] of [
              [
                "highlightBuilding(t,i={}){",
                `setParcelTint(lookup){
                const paint=new Map()
                this.buildings.parcelTint=lookup && ((city,x,y)=>{
                  const color=lookup(...de(city,[x,y]))
                  if(!color)return 0
                  if(!paint.has(color))paint.set(color,Ki({color,opacity:.86}))
                  return paint.get(color)
                })
                this.buildings.change()
              }highlightBuilding(t,i={}){`,
              ],
              [
                "function n(a,s){for(let l=r.length-1;",
                "const parcelTint=this.parcelTint;function n(a,s){for(let l=r.length-1;",
              ],
              [
                "return p}return 0}if(r.length)for(let a of e.landmarks)",
                "return p}return parcelTint?.(e,a,s)??0}if(r.length||parcelTint)for(let a of e.landmarks)",
              ],
              [
                "else if(c&&(n.length||a.length))",
                "else if(c&&(n.length||a.length||this.parcelTint))",
              ],
            ]) {
              if (renderer.split(before).length !== 2)
                throw Error("Review Tiltshift building paint integration after SDK update")
              renderer = renderer.replace(before, after)
            }
            return {
              contents: `import { fetchTiltshiftAsset as fetch } from ${JSON.stringify(resolve("explorer/tiltshift-overview.ts"))};\n${renderer}`,
              loader: "js",
            }
          })
        },
      },
    ],
    legalComments: "eof",
  }),
  build({
    ...options,
    entryPoints: [
      "explorer/explorer.ts",
      "explorer/style.css",
      "explorer/docs.css",
      "explorer/docs.ts",
    ],
    outdir: "dist/public",
    external: ["./vector-map.js", "/nyc/overview.png"],
    loader: { ".png": "dataurl", ".woff2": "dataurl" },
  }),
])
await copyFile("explorer/index.html", "dist/public/index.html")
await copyFile("explorer/docs.html", "dist/public/docs.html")
// Workers Static Assets serves map.html at /map, including on direct reloads.
await copyFile("explorer/index.html", "dist/public/map.html")
await copyFile("explorer/index.html", "dist/public/development.html")
await copyFile("explorer/mta-station.svg", "dist/public/mta-station.svg")
await copyFile("explorer/nyc-nta-2020.bin", "dist/public/nyc-nta-2020.bin")
await copyFile("node_modules/maplibre-gl/LICENSE.txt", "dist/public/maplibre-license.txt")
for (const file of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"])
  await copyFile(`node_modules/maplibre-gl/dist/${file}`, `dist/public/vector/${file}`)
for (const file of ["worker.js", "mesh.bin"])
  await copyFile(`node_modules/@tiltshift-maps/sdk/dist/${file}`, `dist/public/vector/${file}`)
for (const file of ["NOTICE.md", "LICENSE"])
  await copyFile(`node_modules/@tiltshift-maps/sdk/${file}`, `dist/public/tiltshift-${file}.txt`)
for (const dep of ["leaflet", "lucide", "@fontsource-variable/archivo"]) {
  await copyFile(`node_modules/${dep}/LICENSE`, `dist/public/${dep.split("/").pop()}-license.txt`)
}
