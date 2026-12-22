import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { readFile, mkdir, rename, rm, writeFile } from "node:fs/promises"
import { createReadStream } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"

const root = process.env.NYC_BASEMAP_OUTPUT ?? "apps/api/dist/public/nyc"
const output = process.env.NYC_VECTOR_DIR ?? ".alchemy/vector-map"
await mkdir(output, { recursive: true })
execFileSync(
  "uv",
  ["run", "--no-project", "--with", "pillow==12.1.1", "python", "scripts/vector-overview.py", root],
  { stdio: "inherit" },
)
const temp = join(output, `build-${process.pid}.pmtiles`)
const tip = spawn(
  process.env.TIPPECANOE ?? "tippecanoe",
  [
    "-q",
    "-Z12",
    "-z15",
    "--no-feature-limit",
    "--no-tile-size-limit",
    "--no-tiny-polygon-reduction",
    "--no-line-simplification",
    "--buffer=12",
    "-o",
    temp,
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
)
const finished = new Promise<number | null>((resolve) => tip.once("close", resolve))
tip.once("error", (error) => tip.stdin.destroy(error))
tip.stdin.on("error", () => tip.stdin.destroy())
const counts = new Map<string, number>()
type Shape = [number, number][][]
async function emit(
  layer: string,
  id: number,
  shape: Shape,
  properties: Record<string, string | number>,
) {
  const road = layer === "road"
  const feature = {
    type: "Feature",
    id,
    tippecanoe: { layer, minzoom: layer === "building" ? 14 : 12 },
    geometry: { type: road ? "LineString" : "Polygon", coordinates: road ? shape[0] : shape },
    properties,
  }
  counts.set(layer, (counts.get(layer) ?? 0) + 1)
  if (tip.stdin.destroyed) throw new Error("Tippecanoe input closed early")
  if (!tip.stdin.write(JSON.stringify(feature) + "\n")) await once(tip.stdin, "drain")
}
async function data(key: string) {
  return JSON.parse(gunzipSync(await readFile(join(root, key + ".bin"))).toString())
}
try {
  let landId = 0
  for (const polygon of await data("land")) await emit("land", ++landId, polygon, {})
  for (const layer of ["streets", "buildings"]) {
    const keys: string[] = JSON.parse(await readFile(join(root, layer + ".json"), "utf8"))
    const seen = new Set<number>()
    for (const key of keys.sort()) {
      const rows: [number, string, string, number, Shape, string?][] = await data(`${layer}-${key}`)
      for (const [id, kind, name, width, shape, footprint] of rows) {
        if (seen.has(id)) continue
        seen.add(id)
        await emit(
          kind,
          id,
          shape,
          kind === "building"
            ? { bin: name, footprint: footprint ?? "" }
            : kind === "road"
              ? { name, width }
              : { name },
        )
      }
    }
  }
  tip.stdin.end()
  if ((await finished) !== 0) throw new Error("Tippecanoe failed")
  const hash = createHash("sha256")
  for await (const bytes of createReadStream(temp)) hash.update(bytes)
  const sha256 = hash.digest("hex")
  await rename(temp, join(output, `${sha256}.pmtiles`))
  const manifest = {
    sha256,
    counts: Object.fromEntries(counts),
    sources: JSON.parse(await readFile(join(root, "build.json"), "utf8")),
  }
  await writeFile(join(root, "vector.json"), JSON.stringify(manifest))
  console.log(sha256, manifest.counts)
} finally {
  tip.kill()
  await rm(temp, { force: true })
}
