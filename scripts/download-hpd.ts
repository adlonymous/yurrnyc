import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { hpdSlices } from "./hpd-sources.ts"

const dir = process.env.NYC_HPD_DIR
if (!dir) throw new Error("Set NYC_HPD_DIR to a new private directory")
await mkdir(dir)
const slices = hpdSlices()
async function download(slice: (typeof slices)[number]) {
  const base = `https://data.cityofnewyork.us/resource/${slice.dataset}`
  async function get(format: string, select: string, limit?: number) {
    const url = new URL(`${base}.${format}`)
    url.searchParams.set("$select", select)
    if (slice.where) url.searchParams.set("$where", slice.where)
    if (limit) {
      url.searchParams.set("$limit", String(limit))
      url.searchParams.set("$order", slice.id)
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok) throw new Error(`HPD download failed ${slice.file}: ${response.status}`)
    return response
  }
  const counts = (await (await get("json", "count(*)")).json()) as { count: string }[]
  const rows = Number(counts[0]?.count)
  if (!Number.isSafeInteger(rows) || rows < 1 || rows > 500000)
    throw new Error("HPD slice outside expected size")
  const data = Buffer.from(await (await get("csv", slice.fields, rows + 1)).arrayBuffer())
  await writeFile(join(dir!, slice.file), data)
  console.log(slice.file, rows)
  return {
    file: slice.file,
    rows,
    sha256: createHash("sha256").update(data).digest("hex"),
    retrievedAt: new Date().toISOString(),
  }
}
const files = []
for (let i = 0; i < slices.length; i += 3)
  files.push(...(await Promise.all(slices.slice(i, i + 3).map(download))))
await writeFile(join(dir, "manifest.json"), JSON.stringify(files, null, 2))
