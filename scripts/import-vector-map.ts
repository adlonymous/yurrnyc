import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Miniflare } from "miniflare"
import { vectorPartSize } from "../apps/api/src/vector-map.ts"

/** Check the local archive against the browser's pinned release before uploading parts. */
export async function importVectorMap(
  runtime: Miniflare,
  dir = process.env.NYC_VECTOR_DIR ?? ".alchemy/vector-map",
) {
  const { sha256 } = JSON.parse(await readFile("apps/api/dist/public/nyc/vector.json", "utf8"))
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("Invalid vector map release")
  const bytes = await readFile(join(dir, `${sha256}.pmtiles`))
  if (
    createHash("sha256").update(bytes).digest("hex") !== sha256 ||
    bytes.toString("ascii", 0, 7) !== "PMTiles" ||
    bytes[7] !== 3
  )
    throw new Error("Invalid PMTiles archive")
  const bucket = await runtime.getR2Bucket("SNAPSHOTS")
  for (let offset = 0; offset < bytes.length; offset += vectorPartSize) {
    const part = bytes.subarray(offset, offset + vectorPartSize)
    await bucket.put(`map/${sha256}/${offset / vectorPartSize}`, part, {
      sha256: createHash("sha256").update(part).digest("hex"),
    })
  }
  return sha256
}
