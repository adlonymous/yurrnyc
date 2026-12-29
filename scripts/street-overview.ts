import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"

/** Compact local street outlines for rapid pans while detailed blocks are in flight. */
export async function buildStreetOverview(root: string) {
  const keys: string[] = JSON.parse(await readFile(join(root, "streets.json"), "utf8"))
  const blocks: Record<string, number[]> = {}
  for (const key of keys) {
    const bytes = await readFile(join(root, `streets-${key}.bin`))
    const records: [number, string, string, number, [number, number][][]][] = JSON.parse(
      gunzipSync(bytes).toString(),
    )
    const coords: number[] = []
    for (const [, kind, , , shape] of records) {
      if (kind !== "road") continue
      for (const line of shape) {
        coords.push(line.length)
        for (const [lng, lat] of line)
          coords.push(Math.round((lng + 74) * 1e5), Math.round((lat - 40.7) * 1e5))
      }
    }
    if (coords.length) blocks[key] = coords
  }
  await writeFile(join(root, "street-overview.bin"), gzipSync(JSON.stringify(blocks)))
}
if (import.meta.main)
  await buildStreetOverview(process.env.NYC_BASEMAP_OUTPUT ?? "apps/api/dist/public/nyc")
