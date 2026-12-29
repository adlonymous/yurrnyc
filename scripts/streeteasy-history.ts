import { mkdirSync, writeFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { unzipSync } from "fflate"
import { parse } from "csv-parse/sync"
import {
  marketMonths,
  marketMetrics,
  marketReportName,
  marketAreaKey,
  saleCuts,
  rentalCuts,
  type MarketMetric,
  type MarketReport,
} from "../apps/api/src/streeteasy-history.ts"

/** Reject calendar drift, duplicate geography and malformed numbers before publishing. */
export function parseMarketReport(bytes: Uint8Array, metric: string, through: string) {
  const input = parse(bytes, { bom: true, skip_empty_lines: true }) as string[][]
  const header = input.shift()!
  const index = metric === "priceIndex" || metric === "rentalIndex"
  const months = marketMonths(index ? (metric === "priceIndex" ? 2005 : 2007) : 2010, through)
  const rows: MarketReport["rows"] = {}
  function number(raw: string) {
    if (raw === "") return null
    if (!raw.trim() || !Number.isFinite(Number(raw)))
      throw new Error(`Invalid StreetEasy number: ${metric}`)
    return Number(raw)
  }
  function add(key: string, values: string[]) {
    if (Object.hasOwn(rows, key) || values.length !== months.length)
      throw new Error(`Invalid StreetEasy series: ${key}`)
    rows[key] = values.map(number)
  }
  if (index) {
    if (
      header.join() !== "month,Brooklyn,Manhattan,NYC,Queens" ||
      input.map((row) => row[0]).join() !== months.join()
    )
      throw new Error(`Invalid StreetEasy index calendar: ${metric}`)
    for (const [column, name] of header.entries())
      if (column)
        add(
          name === "NYC" ? "city:NYC" : `borough:${name}`,
          input.map((row) => row[column]!),
        )
  } else {
    if (header.join() !== ["areaName", "Borough", "areaType", ...months].join())
      throw new Error(`Invalid StreetEasy calendar: ${metric}`)
    for (const [name, borough, type, ...values] of input) {
      if (!name || !["city", "borough", "neighborhood"].includes(type!))
        throw new Error(`Invalid StreetEasy area: ${name}`)
      add(type === "neighborhood" ? marketAreaKey(borough!, name) : `${type}:${name}`, values)
    }
  }
  return { months, rows }
}

/** Archive all 45 reports, retaining unsupported geography and flagged raw values for review. */
export function exportMarketHistory(
  files: Record<string, Uint8Array>,
  out: string,
  through: string,
  source: readonly string[],
  mapped: Set<string>,
) {
  const dir = `${out}/history`
  mkdirSync(dir, { recursive: true })
  const names = new Set(["priceIndex_All", "rentalIndex_All"])
  for (const metric of Object.keys(marketMetrics) as MarketMetric[]) {
    for (const cut of marketMetrics[metric][1] === "rent" ? rentalCuts : saleCuts)
      names.add(`${marketReportName(metric)}_${cut}`)
  }
  if (names.size !== 45 || Object.keys(files).length !== names.size)
    throw new Error("Unexpected StreetEasy report inventory")
  const inventory = []
  const unmapped = new Set<string>()
  for (const name of names) {
    const data = Object.values(unzipSync(files[`${name}.zip`]!))
    if (data.length !== 1) throw new Error(`Unexpected StreetEasy file count: ${name}`)
    const report = parseMarketReport(data[0]!, name.split("_")[0]!, through)
    const keys = Object.keys(report.rows)
    if (keys.length !== (name.includes("Index_") ? 4 : 182))
      throw new Error(`Incomplete StreetEasy geography: ${name}`)
    for (const key of keys)
      if (key.startsWith("neighborhood:") && !mapped.has(key.slice("neighborhood:".length)))
        unmapped.add(key)
    const values = Object.values(report.rows)
      .flat()
      .filter((n) => n !== null)
    inventory.push({
      name,
      start: report.months[0],
      rows: keys.length,
      observations: values.length,
      negative: values.filter((n) => n < 0).length,
    })
    writeFileSync(`${dir}/${name}.bin`, gzipSync(JSON.stringify(report)))
  }
  if ([...unmapped].join() !== "neighborhood:Queens:New Hyde Park")
    throw new Error("Unexpected StreetEasy unmapped geography")
  writeFileSync(
    `${dir}/manifest.json`,
    JSON.stringify({ version: 1, source, through, unmapped: [...unmapped], inventory }),
  )
  console.log(
    "StreetEasy reports",
    inventory.length,
    "observations",
    inventory.reduce((n, r) => n + r.observations, 0),
  )
}
