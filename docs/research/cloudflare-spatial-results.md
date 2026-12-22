# Cloudflare spatial feasibility: first hosted run

**Decision:** Advance D1 to a larger interactive-query test. Keep R2 for snapshots and compare grouped objects for bulk retrieval. Defer one-object-per-H3-cell serving until its extra requests show a measurable benefit. This experiment covers spatial reads, not a citywide ingestion or capacity test.

## Results

All 825 hosted queries across two runs matched the independently calculated counts **and** ID-set digests. Only the second, interleaved run is used below. [Per-case timings and counters](../../catalog/research/nyc-spatial-benchmark.csv) include the local comparison. Times are client wall-clock milliseconds through reading the complete response, before client JSON parsing and validation.

| Strategy | Hosted p50 | Hosted p95 | Local p50 | Local p95 | Mean reads per query | Mean exact distance checks |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| R2 full scan | 171.3 | 413.2 | 1.53 | 11.47 | 1 GET, 236,255 B | 2,820 |
| R2 bounding box | 199.5 | 522.8 | 1.32 | 10.40 | 1 GET, 236,255 B | 944 |
| R2 grouped coordinates | 201.2 | 416.3 | 1.20 | 4.83 | 1 GET, 86,615 B | 143 |
| R2 H3 resolution 9 | 204.9 | 435.3 | 2.27 | 12.84 | 8.53 GETs, 133,635 B | 944 |
| D1 covering index | 36.5 | 484.2 | 1.41 | 14.89 | 1 query, 1,437 rows read | 944 |

D1 had the lowest median in both runs (31.0 ms in the initial sequential run). Its interleaved median increased from 34.1 ms at 100 m to 116.8 ms at 500 m. All strategies returned every matching ID, up to 7,192 IDs. Separate summary queries from paginated evidence in the next test to measure the impact of response size. D1 did not win on p95. The relative ranking of the R2 layouts changed between runs.

Grouping coincident locations kept every ID and cut R2 object bytes by 63% versus the full scan. The H3 layout fetched a manifest and the populated cells whose coordinate extents overlapped the search box. It used up to 18 GETs. These results apply to these layouts, not every way of using H3.

## Protocol and limits

- Input: 14,101 ungrouped `:id`, latitude and longitude triples from the [five frozen NYC samples](spatial-benchmark.md). Validate the input ID digest before loading. Keep all reference distances and expected digests outside the Worker. No apartment, owner or complaint details were uploaded.
- Each BIN labels an already bounded study area. The test excludes citywide partition discovery and temporal filtering. D1 indexed `(bin, latitude, longitude, id)`. R2 stored uncompressed JSON. All optimized paths used the same conservative NYC-only bounding box and inclusive WGS84 distance predicate.
- First hosted pass: five strategies × 15 cases × five rounds, run strategy by strategy. Second pass: 450 requests, rotating the starting strategy by case and round, on the same seeded stage. Discard the first round for percentiles, leaving 75 observations per strategy. Local Miniflare: 20 measured rounds per strategy after the first round. Percentiles use nearest ranks over pooled samples, with equal weight per case. CSV times rounded to 0.001 ms. A first pass does not guarantee a cold isolate.
- One client with serial requests. No forced cold starts, concurrent load, production cache, CPU profiling or isolated Worker memory measurement. The local runtime excludes real network and storage latency. The 825 successful requests verify this narrow workload only.
- Based on published [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [Workers/R2](https://developers.cloudflare.com/workers/platform/pricing/) rates, one million queries with this mix would consume about 1.44 billion D1 row reads or 1–8.53 million R2 GETs. At marginal paid rates after allowances, that is roughly $1.44 for D1 reads or $0.36–$3.07 for R2 Standard reads. These are alternatives and exclude storage, writes, Worker requests, CPU, and plan charges. They are not actual bills.

## Reproduce

`pnpm bench:spatial` runs offline using expanded coordinate weights and synthetic IDs. Set `NYC_SOURCE_DIR` to a private directory containing original `nyc-spatial-<bin>.json` arrays to validate actual source IDs. The live source can drift. Never replace a failed digest with current results without a new versioned reference. `BENCH_RAW=1` includes the individual timings and operation counts in the JSON output. CI only gates on correctness.

Hosted execution requires a configured Alchemy Cloudflare profile, R2 enabled, and an isolated disposable stage. The following commands create billable resources. Use a fresh stage and destroy it even after a failed run. `forceDestroy` empties the fixture bucket. The shared Alchemy state store persists independently.

```sh
export BENCH_SECRET="$(openssl rand -hex 32)"
stage="spatial-$(date +%s)"
stack=scripts/benchmarks/hosted-stack.ts
pnpm exec alchemy deploy --config "$stack" --stage "$stage"
export BENCH_URL="$(pnpm exec alchemy state read "YurrSpatialProbe/$stage/output" | jq -er .url)"
BENCH_REPEATS=5 BENCH_RAW=1 pnpm --silent bench:spatial
pnpm exec alchemy destroy --config "$stack" --stage "$stage"
unset BENCH_URL BENCH_SECRET
```

Use `BENCH_REUSE=1` only after a complete successful seed of the same stage and fixture. A partially seeded database must be destroyed and recreated. The benchmark Worker is separate from the application and requires a temporary bearer secret. At the end of this experiment Alchemy confirmed deletion of the Worker, D1 database and R2 bucket.
