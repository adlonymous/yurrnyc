import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

const directory = process.env.NYC_ADDRESS_DIR
if (!directory) throw new Error("Set NYC_ADDRESS_DIR to a new private directory")
await mkdir(directory)
const sources = [
  {
    dataset: "uf93-f8nk",
    columns:
      "addresspointid,boroughcode,house_number,house_number_suffix,full_street_name,zipcode,bin,the_geom",
    order: "addresspointid,:id",
    count: 967871,
  },
  {
    dataset: "5zhs-2jue",
    columns: "bin,doitt_id,base_bbl,mappluto_bbl",
    order: "doitt_id,:id",
    count: 1082840,
  },
]
const receipts = await Promise.all(
  sources.map(async (source) => {
    const url = new URL(`https://data.cityofnewyork.us/resource/${source.dataset}.csv`)
    const countUrl = new URL(`https://data.cityofnewyork.us/resource/${source.dataset}.json`)
    countUrl.searchParams.set("$select", "count(*)")
    const countResponse = await fetch(countUrl, { signal: AbortSignal.timeout(30000) })
    if (!countResponse.ok) throw new Error(`Address count unavailable: ${source.dataset}`)
    const rows = Number((await countResponse.json())[0]?.count)
    if (!Number.isSafeInteger(rows) || Math.abs(rows - source.count) > source.count * 0.05)
      throw new Error(`Address count outside review threshold: ${source.dataset}`)
    url.searchParams.set("$select", source.columns)
    url.searchParams.set("$order", source.order)
    url.searchParams.set("$limit", String(rows + 1))
    const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body)
      throw new Error(`NYC address download failed: ${response.status} ${source.dataset}`)
    await writeFile(
      join(directory, `${source.dataset}.csv`),
      new Uint8Array(await response.arrayBuffer()),
    )
    return rows
  }),
)
await writeFile(
  join(directory, "counts.json"),
  JSON.stringify({ points: receipts[0], footprints: receipts[1] }),
)
await writeFile(join(directory, "retrieved.txt"), new Date().toISOString())
