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
await Promise.all(
  sources.map(async (source) => {
    const url = new URL(`https://data.cityofnewyork.us/resource/${source.dataset}.csv`)
    url.searchParams.set("$select", source.columns)
    url.searchParams.set("$order", source.order)
    url.searchParams.set("$limit", String(source.count + 1))
    const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
    if (!response.ok || !response.body)
      throw new Error(`NYC address download failed: ${response.status} ${source.dataset}`)
    await writeFile(
      join(directory, `${source.dataset}.csv`),
      new Uint8Array(await response.arrayBuffer()),
    )
  }),
)
await writeFile(join(directory, "retrieved.txt"), new Date().toISOString())
