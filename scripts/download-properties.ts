import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "csv-parse/sync"

// Never request the unfiltered PLUTO owner column. HPD also contains free text
// in its corporation field; apply the same stricter allowlist before writing.
const suffixes = [
  " LLC",
  " L.L.C.",
  " INC",
  " INC.",
  " CORP",
  " CORP.",
  " CORPORATION",
  " LP",
  " L.P.",
  " LTD",
  " LTD.",
  " LLP",
  " HDFC",
]
const corporate = suffixes.map((s) => `upper(ownername) like '%${s}'`).join(" OR ")

/** Accept only single organization labels with an explicit corporate suffix. */
export function propertyOrganization(value: string) {
  const label = value.toUpperCase().trim().replace(/ +/g, " ")
  return /^[A-Z0-9][A-Z0-9 .,'&()-]{1,119}$/.test(label) &&
    !/\d{7}|\d{3}[-. ]\d{3}[-. ]\d{4}|\b(?:ATTN|CARE OF|TRUSTEE|DBA|ESTATE OF|C O)\b/.test(label) &&
    suffixes.some((s) => label.endsWith(s))
    ? label
    : ""
}

/** Full NYC projections; one PLUTO file per borough to bound query sizes. */
export const propertySlices = [
  ...[1, 2, 3, 4, 5].map((boro) => ({
    dataset: "64uk-42ks",
    file: `pluto-${boro}.jsonl`,
    where: `borocode=${boro}`,
    fields: `bbl,yearbuilt,unitsres,unitstotal,numbldgs,bldgclass,ownertype,version,case(${corporate},ownername) as organization`,
    order: "bbl",
    columns: "bbl,yearbuilt,unitsres,unitstotal,numbldgs,bldgclass,ownertype,version,organization",
  })),
  {
    dataset: "tesw-yqqr",
    file: "registrations.jsonl",
    where: "",
    fields:
      "registrationid,buildingid,bin,boroid,block,lot,lastregistrationdate,registrationenddate",
    order: "registrationid,buildingid",
  },
  {
    dataset: "feu5-w2e2",
    file: "organizations.jsonl",
    where: "type in ('Agent','CorporateOwner') AND corporationname is not null",
    fields: "registrationid,type,corporationname",
    order: "registrationcontactid",
  },
]

async function get(url: URL) {
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
  if (!response.ok) throw new Error(`Property download failed: ${url.pathname} ${response.status}`)
  return response
}

async function download(directory: string, slice: (typeof propertySlices)[number]) {
  const { dataset, file, where, fields, order } = slice
  const url = new URL(`https://data.cityofnewyork.us/resource/${dataset}.csv`)
  if (where) url.searchParams.set("$where", where)
  url.searchParams.set("$select", "count(*)")
  const count = Number(parse(await (await get(url)).text())[1]?.[0])
  if (!Number.isSafeInteger(count) || count < 1 || count > 750000)
    throw new Error(`Property source size unexpected: ${file}`)
  url.searchParams.set("$select", fields)
  url.searchParams.set("$limit", String(count + 1))
  url.searchParams.set("$order", order)
  const result: string[][] = parse(await (await get(url)).text())
  if (
    result.shift()?.join(",") !== ("columns" in slice ? slice.columns : fields) ||
    result.length !== count
  )
    throw new Error(`Property schema or count mismatch: ${file}`)
  const lines: string[] = []
  for (const row of result) {
    if (dataset !== "tesw-yqqr") {
      const org = propertyOrganization(row.pop()!)
      if (!org && dataset === "feu5-w2e2") continue
      row.push(org)
    }
    lines.push(JSON.stringify(row))
  }
  const bytes = lines.join("\n") + "\n"
  await writeFile(join(directory, file), bytes)
  console.log(file, lines.length, count)
  return {
    file,
    dataset,
    rows: lines.length,
    sourceRows: count,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    retrievedAt: new Date().toISOString(),
  }
}

async function revisions() {
  const revisions = new Map<string, string>()
  await Promise.all(
    [...new Set(propertySlices.map((s) => s.dataset))].map(async (dataset) => {
      const metadata = (await (
        await get(new URL(`https://data.cityofnewyork.us/api/views/${dataset}.json`))
      ).json()) as { rowsUpdatedAt: number }
      revisions.set(dataset, new Date(metadata.rowsUpdatedAt * 1000).toISOString())
    }),
  )
  return revisions
}

if (import.meta.main) {
  const directory = process.argv[2]
  if (!directory) throw new Error("Usage: node scripts/download-properties.ts NEW_DIRECTORY")
  await mkdir(directory)
  const before = await revisions()
  const files = []
  for (let i = 0; i < propertySlices.length; i += 2)
    files.push(
      ...(await Promise.all(propertySlices.slice(i, i + 2).map((s) => download(directory, s)))),
    )
  const after = await revisions()
  const manifest = files.map((f) => {
    const updatedAt = before.get(f.dataset)
    if (updatedAt !== after.get(f.dataset)) throw new Error(`Property source changed: ${f.dataset}`)
    return { ...f, updatedAt }
  })
  await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2))
}
