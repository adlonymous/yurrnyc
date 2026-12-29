import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "csv-parse/sync"
import { setTimeout as delay } from "node:timers/promises"

const streets = "boroughname,onstreetname,fromstreetname,tostreetname,wkt"
const complaints =
  "cmplnt_num,rpt_dt,ofns_desc,law_cat_cd,round(latitude,3) as lat,round(longitude,3) as lon"
const issued = (field: string) => `${field} >= '2025-12-01' and ${field} < '2026-12-01'`
/** Fixed snapshot queries; never request permit contacts or complaint demographics. */
export const streetQueries = {
  blocks: ["tqtj-sjs8", streets, "wkt is not null"],
  roadwork: [
    "tqtj-sjs8",
    `permitnumber,permitissuedate,permittypedesc,issuedworkstartdate,issuedworkenddate,${streets}`,
    issued("permitissuedate"),
  ],
  parking: [
    "nfid-uabd",
    ":id as row_id,sign_x_coord,sign_y_coord,sign_code,sign_description,on_street,side_of_street",
    "record_type = 'Current'",
  ],
  dob: [
    "rbx6-tga4",
    "work_permit,sequence_number,issued_date,work_type,permit_status,latitude,longitude",
    issued("issued_date"),
  ],
  legacy: [
    "ipu4-2q9a",
    "permit_si_no,issuance_date,permit_type,work_type,permit_status,gis_latitude,gis_longitude",
    "issuance_date like '12/%/2025' or (issuance_date like '%/2026' and issuance_date not like '12/%')",
  ],
  historic: ["qgea-i56i", complaints, "rpt_dt >= '2025-12-01' and rpt_dt < '2026-01-01'"],
  current: ["5uac-w243", complaints, "rpt_dt >= '2026-01-01' and rpt_dt < '2026-12-01'"],
} as const

async function download(dir: string, key: keyof typeof streetQueries) {
  const [id, fields, where] = streetQueries[key]
  async function request(select: string) {
    const url = new URL(`https://data.cityofnewyork.us/resource/${id}.csv`)
    url.searchParams.set("$select", select)
    url.searchParams.set("$where", where)
    url.searchParams.set("$limit", "1000000")
    if (key === "blocks") url.searchParams.set("$group", streets)
    for (let n = 1; ; n++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
        if (!response.ok)
          throw new Error(
            `Street source ${key} ${response.status}: ${(await response.text()).slice(0, 300)}`,
          )
        return Buffer.from(await response.arrayBuffer())
      } catch (error) {
        if (n === 3) throw error
        console.warn(error)
        await delay(n * 2000)
      }
    }
  }
  const data = await request(fields)
  const count = key === "blocks" ? null : Number(parse(await request("count(*)"))[1]?.[0])
  await writeFile(join(dir, key + ".csv"), data, { mode: 0o600 })
  await writeFile(
    join(dir, key + ".json"),
    JSON.stringify({ count, retrievedAt: new Date().toISOString() }),
  )
  console.log(key, data.length, count)
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) throw new Error("Specify private street source directory")
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const keys = process.argv.length > 3 ? process.argv.slice(3) : Object.keys(streetQueries)
  const results = await Promise.allSettled(
    keys.map((key) => download(dir, key as keyof typeof streetQueries)),
  )
  for (const r of results)
    if (r.status === "rejected") {
      console.error(r.reason)
      process.exitCode = 1
    }
}
