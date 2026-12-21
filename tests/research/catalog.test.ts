import { readFileSync } from "node:fs"
import { parse } from "csv-parse/sync"
import { it, expect } from "vitest"
import providers from "../../catalog/providers/sources.json"
import socrata from "../../catalog/datasets/nyc-socrata.json"
import external from "../../catalog/datasets/nyc-external.json"
import { capabilities } from "../../catalog/capabilities/nyc.json"
import { gaps } from "../../catalog/gaps/nyc.json"
import sync from "../../catalog/research/nyc-sync-window.json"

it("keeps provider, source, capability and gap references intact", () => {
  const datasets = [...socrata, ...external]
  for (const list of [datasets, providers, capabilities]) {
    expect(new Set(list.map((r) => r.id)).size).toBe(list.length)
  }
  expect(new Set(datasets.map((d) => d.provider))).toEqual(new Set(providers.map((p) => p.id)))
  expect(new Set(capabilities.flatMap((c) => c.sources))).toEqual(
    new Set(datasets.map((d) => d.id)),
  )
  for (const gap of gaps) expect(capabilities.some((c) => c.id === gap.capability)).toBe(true)
})

it("preserves both NYCHA reference IDs for every residential match", () => {
  const rows: Record<string, string>[] = parse(
    readFileSync("catalog/research/nyc-residential-geosearch.csv"),
    { columns: true },
  )
  expect(rows).toHaveLength(50)
  for (const row of rows) {
    expect(row.top_bin).toMatch(/^\d{7}$/)
    expect(row.top_bbl).toMatch(/^\d{10}$/)
    expect([row.top_bin, row.top_bbl]).toEqual([row.nycha_bin, row.nycha_bbl])
  }
})

it("reconciles the tied timestamp pagination evidence", () => {
  const sample = sync.pagination
  const observation = sync.observations.find((r) => r.dataset === sample.dataset)
  expect(sample.pageSizes.reduce((n, page) => n + page, 0)).toBe(sample.distinctPortalIds)
  expect(observation?.largestTie).toBe(sample.distinctPortalIds)
  expect(sample.matchedSingleRead).toBe(true)
})
