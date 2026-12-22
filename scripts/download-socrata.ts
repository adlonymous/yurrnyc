import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createHash } from "node:crypto"

type Slice = { dataset: string; fields: string; file: string; where: string; id: string }
async function download(dir: string, slice: Slice) {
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
    if (!response.ok) throw new Error(`Socrata download failed ${slice.file}: ${response.status}`)
    return response
  }
  const counts = (await (await get("json", "count(*)")).json()) as { count: string }[]
  const rows = Number(counts[0]?.count)
  if (!Number.isSafeInteger(rows) || rows < 1 || rows > 750000)
    throw new Error(`Socrata slice outside expected size: ${slice.file}`)
  const data = Buffer.from(await (await get("csv", slice.fields, rows + 1)).arrayBuffer())
  await writeFile(join(dir, slice.file), data)
  console.log(slice.file, rows)
  return {
    file: slice.file,
    rows,
    sha256: createHash("sha256").update(data).digest("hex"),
    retrievedAt: new Date().toISOString(),
  }
}
/** Write the manifest last so incomplete source downloads cannot be published. */
export async function downloadSocrataSlices(dir: string, slices: Slice[]) {
  await mkdir(dir)
  const files = []
  for (let i = 0; i < slices.length; i += 3)
    files.push(...(await Promise.all(slices.slice(i, i + 3).map((slice) => download(dir, slice)))))
  await writeFile(join(dir, "manifest.json"), JSON.stringify(files, null, 2))
}
