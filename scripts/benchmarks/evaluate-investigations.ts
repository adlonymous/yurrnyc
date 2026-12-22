import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parse } from "csv-parse/sync"
import { answerQuestion, planQuestion } from "../../apps/api/explorer/investigation-agent.ts"
import type { HpdEvent } from "../../apps/api/src/hpd-events.ts"
import { createLocalWorker } from "../local-worker.ts"
import { initializeInspections } from "../inspection-import.ts"
import { publishAddresses } from "../address-import.ts"
import { validateGeoSearch } from "../address-aliases.ts"
import { normalizeListingAddress } from "../../apps/api/src/nyc-address.ts"
import { importHpdHistory } from "../hpd-import.ts"
import { housingQuestions, readHousingReference } from "./investigation-reference.ts"
import listings from "../../catalog/evaluation/listings.json" with { type: "json" }
import bank from "../../catalog/evaluation/questions.json" with { type: "json" }
import registry from "../../catalog/evaluation/registry.json" with { type: "json" }
import catalog from "../../catalog/capabilities/nyc.json" with { type: "json" }
import gaps from "../../catalog/gaps/nyc.json" with { type: "json" }

import baseline from "../../catalog/evaluation/baseline.json" with { type: "json" }

const knownMisses = new Set(baseline.unresolvedLotteries)
const gapCases = Object.entries(bank.gaps).flatMap(([capability, texts]) => {
  const gap = gaps.gaps.find((g) => g.capability === capability)
  assert(gap)
  return texts.map((text) => ({ ...gap, text, declined: "message" in planQuestion(text) }))
})
assert.deepEqual(Object.keys(registry).sort(), catalog.capabilities.map((c) => c.id).sort())
for (const [status, scope] of Object.values(registry)) {
  assert(status && ["available", "partial", "unsupported"].includes(status) && scope)
}
assert.equal(new Set(listings.map((l) => l.bin)).size, 100)
assert.equal(new Set(listings.map((l) => l.lottery)).size, 100)
assert.equal(new Set(listings.map((l) => l.borough)).size, 5)
const questions = [...housingQuestions, ...gapCases]
assert.equal(new Set(questions.map((q) => q.text)).size, questions.length)
assert.equal(questions.length, 250)
const reference = readHousingReference()
const source = "catalog/evaluation/sources"
const runtime = createLocalWorker()
const latencies: number[] = []
const missed: string[] = []
const failures: unknown[] = []
const results: unknown[] = []
let checked = 0,
  positive = 0,
  cited = 0
try {
  await initializeInspections(runtime)
  const points = readFileSync(`${source}/uf93-f8nk.csv`)
  const footprints = readFileSync(`${source}/5zhs-2jue.csv`)
  const publish = (supplements?: Parameters<typeof publishAddresses>[5]) =>
    publishAddresses(
      runtime,
      points,
      footprints,
      "2026-12-22T04:42:10.548Z",
      {
        points: parse(points).length - 1,
        footprints: parse(footprints).length - 1,
      },
      supplements,
    )
  const pad = readFileSync(`${source}/pad26c.csv.gz`)
  const geosearch = readFileSync(`${source}/geosearch.json`)
  const pointsVersion = await publish()
  const padVersion = await publish({ pad })
  const addressVersion = await publish({ pad, geosearch })
  const snapshotId = await importHpdHistory(runtime, source)
  assert.equal(pointsVersion, baseline.addressVersion, "Address evaluation release changed")
  assert.equal(padVersion, baseline.padVersion)
  assert.equal(addressVersion, baseline.combinedVersion)
  assert.equal(snapshotId, baseline.snapshotId, "HPD evaluation release changed")
  const geoRows: Parameters<typeof validateGeoSearch>[0][] = JSON.parse(geosearch.toString())
  const comparisons = []
  for (const listing of listings) {
    const { lottery, address } = listing
    const probe = async (version: string) => {
      const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
        method: "POST",
        body: JSON.stringify({
          city: "us-ny-nyc",
          capability: "housing_conditions",
          area: { origin: { address, addressVersion: version } },
          snapshotId,
          period: { fromInclusive: "2026-11-01", toExclusive: "2026-12-01" },
        }),
      })
      const data = (await response.json()) as { resolution?: { bin: string }; error?: string }
      if (response.status === 404 && data.error === "No exact NYC address match") return null
      assert(response.ok, address)
      assert.equal(data.resolution?.bin, listing.bin, address)
      return data.resolution.bin
    }
    const geo = geoRows.find((row) => row.address === normalizeListingAddress(address))
    assert(geo, address)
    comparisons.push({
      lottery,
      expected: listing.bin,
      points: await probe(pointsVersion),
      pad: await probe(padVersion),
      geosearch: validateGeoSearch(geo)?.bin ?? null,
    })
    const periods = Object.values(bank.housing_conditions.periods)
    for (const start of periods) {
      const fromInclusive = start ?? "2026-09-01"
      const period = { fromInclusive, toExclusive: "2026-12-01" }
      const input = {
        city: "us-ny-nyc",
        capability: "housing_conditions",
        area: { origin: { address, addressVersion } },
        period,
        snapshotId,
      }
      const evidence: HpdEvent[] = []
      const cursors = new Set<string>()
      let cursor: string | null = null
      let queryId: string | undefined
      let total = 0
      do {
        const before = performance.now()
        const response = await runtime.dispatchFetch("http://localhost/v1/investigations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...input, ...(cursor ? { cursor } : {}) }),
        })
        const page = (await response.json()) as {
          error?: string
          queryId: string
          query: typeof input
          resolution: { bin: string; hpdBuildingId: string; addressVersion: string }
          total: number
          evidence: HpdEvent[]
          nextCursor: string | null
        }
        latencies.push(performance.now() - before)
        if (
          response.status === 404 &&
          page.error === "No exact NYC address match" &&
          !queryId &&
          start === periods[0]
        ) {
          missed.push(lottery)
          if (!knownMisses.has(lottery)) failures.push({ lottery, address, error: page.error })
          break
        }
        assert(response.ok, `${address}: ${page.error}`)
        assert.equal(page.resolution.bin, listing.bin, address)
        assert.equal(page.resolution.hpdBuildingId, listing.building, address)
        assert.equal(page.resolution.addressVersion, addressVersion)
        assert.equal(page.query.snapshotId, snapshotId)
        assert.deepEqual(page.query.period, period)
        assert(page.queryId && (!queryId || queryId === page.queryId))
        queryId = page.queryId
        total = page.total
        evidence.push(...page.evidence)
        cursor = page.nextCursor
        if (cursor) {
          assert(!cursors.has(cursor) && evidence.length < total)
          cursors.add(cursor)
        }
      } while (cursor)
      if (!queryId) break
      assert.equal(evidence.length, total)
      const expected = reference(listing, fromInclusive)
      assert.equal(
        total,
        expected.get("complaints")!.ids.length + expected.get("violations")!.ids.length,
      )
      results.push({
        lottery,
        queryId,
        period,
        selectedPeriod: start === null,
        expected: Object.fromEntries(expected),
      })
      for (const question of housingQuestions.filter((q) => q.from === (start ?? undefined))) {
        const plan = planQuestion(question.text)
        const target = expected.get(question.subject)!
        if (
          "message" in plan ||
          plan.source !== "housing_conditions" ||
          plan.subject !== question.subject ||
          plan.latest !== question.latest ||
          plan.from !== question.from ||
          plan.meters !== undefined
        ) {
          failures.push({ lottery, question, plan })
          continue
        }
        const answer = answerQuestion(plan, evidence)
        const ids = answer.items
          .map((r) => ("kind" in r ? `${r.kind}:${r.sourceId}` : "unexpected"))
          .sort()
        const exact = JSON.stringify(ids) === JSON.stringify(target.ids)
        if (target.count > 0) {
          positive++
          if (exact) cited++
        }
        const latest = answer.text.match(/Most recent date: ([\d-]+)/)?.[1]
        if (
          !exact ||
          !answer.text.startsWith(
            `HPD records for this building show ${target.count.toLocaleString("en-US")} `,
          ) ||
          latest !== (question.latest ? target.latest : undefined)
        ) {
          failures.push({ lottery, question, target, ids, text: answer.text })
        } else checked++
      }
    }
  }
  const summary = {
    addressPointMatches: comparisons.filter((c) => c.points).length,
    withPadMatches: comparisons.filter((c) => c.pad).length,
    geoSearchOnlyMatches: comparisons.filter((c) => c.geosearch === c.expected).length,
    geoSearchOnlyWrong: comparisons.filter((c) => c.geosearch && c.geosearch !== c.expected).length,
    listings: listings.length,
    resolved: listings.length - missed.length,
    uniquePrompts: questions.length,
    housingPrompts: housingQuestions.length,
    verifiedHousingChecks: checked,
    blockedHousingChecks: missed.length * housingQuestions.length,
    positiveChecks: positive,
    exactPositiveCitations: cited,
    unsupported: gapCases.length,
    declined: gapCases.filter((g) => g.declined).length,
    failures: failures.length,
    workerPageP95ms: Math.ceil(
      latencies.sort((a, b) => a - b)[Math.ceil(latencies.length * 0.95) - 1]!,
    ),
  }
  mkdirSync("coverage", { recursive: true })
  writeFileSync(
    "coverage/investigations.json",
    JSON.stringify(
      {
        summary,
        comparisons,
        pointsVersion,
        padVersion,
        addressVersion,
        snapshotId,
        registry,
        missed: listings.filter((l) => missed.includes(l.lottery)),
        failures,
        gapCases,
        housingQuestions,
        results,
      },
      null,
      2,
    ),
  )
  console.log("YurrNYC investigation evaluation", summary)
  assert(
    summary.addressPointMatches >= 81 && summary.withPadMatches >= 91,
    "Local resolver coverage declined",
  )
  assert(
    summary.geoSearchOnlyMatches >= 96 && summary.geoSearchOnlyWrong <= 2,
    "GeoSearch validation regressed",
  )
  assert.equal(summary.unsupported, summary.declined, "Unsupported question accepted")
  assert.equal(failures.length, 0, "Investigation regression; see coverage/investigations.json")
  assert.equal(checked + summary.blockedHousingChecks, listings.length * housingQuestions.length)
  assert(positive > 0)
  assert(
    summary.workerPageP95ms <= baseline.maxPageP95ms,
    "Local Worker page latency exceeded budget",
  )
} finally {
  await runtime.dispose()
}
