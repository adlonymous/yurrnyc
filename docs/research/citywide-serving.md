# Citywide D1 serving experiment

**Recommendation:** Return a count and up to 250 evidence IDs on the first request. Fetch more pages on demand. At five concurrent requests, the first page averaged 2,423 bytes versus 15,805 for all IDs, with median latency of 103 versus 154 ms. A count alone saved bytes but showed little latency benefit here.

## Hosted results, 2026-12-22 UTC

All 270 timed responses passed their mode-specific checks. Before timing, 56 page requests reconstructed all 15 [reference ID sets](spatial-benchmark.md) exactly, including 7,192 Manhattan IDs. The timed checks compared counts for every mode, first pages against the verified prefixes, and full responses against independent ID digests.

| Concurrent requests | Response | Median ms | p95 ms | Mean JSON bytes | Requests/s |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | Count | 83.1 | 213.6 | 74 | 8.3 |
| 1 | First page | 62.8 | 209.9 | 2,423 | 11.6 |
| 1 | All IDs | 84.3 | 224.5 | 15,805 | 10.0 |
| 5 | Count | 105.8 | 260.0 | 74 | 31.7 |
| 5 | First page | 103.4 | 206.8 | 2,423 | 34.1 |
| 5 | All IDs | 154.4 | 248.0 | 15,805 | 23.5 |

[Measurements](../../catalog/research/nyc-citywide-serving.csv): 45 observations per row, three rounds of five origins × three radii, rotating mode order. One client ran serial requests first, then batches of five, waiting for each batch. Latency includes HTTP, response parsing and byte counting. Percentiles use nearest ranks. Throughput includes validation; count `round_elapsed_ms` once per concurrency, mode and round. Bytes measure decoded JSON. This short run cannot establish sustained capacity or a production latency guarantee.

The Worker derived cell keys from coordinates and radius alone. D1 stored one JSON payload per populated 0.005° grid cell, with coincident locations grouped, IDs sorted, and groups ordered by latitude and longitude. Each request read intersecting cells in key order and applied a bounding box and inclusive WGS84 filter. D1 reported 10.6 rows read on average (24 maximum) and mean SQL duration of 0.49 ms. A row can contain thousands of IDs. Every page repeats the same reads and distance checks; pagination saves response bytes. Offsets require a fixed snapshot. The [earlier experiment](cloudflare-spatial-results.md) used a different index and preselected study areas, so its timings are not directly comparable.

## Replay

The NYC rodent inspections source had 1,137,229 records in the date window. The coordinate filter retained 1,109,871 unique IDs in 2,862 cells, excluding 27,358 records with missing or out-of-bounds coordinates. This tests one dataset at citywide volume with five query locations. Only coordinates and IDs went to D1.

Fetch five December-to-December slices into a private directory. Live data may drift. Compare the sorted CSV checksum including all five headers before deployment. The runner also checks the sorted ID digest and cell count.

```bash
export NYC_CITY_DIR="$(mktemp -d)"
for y in {2021..2025}; do
  curl -fsSG https://data.cityofnewyork.us/resource/p937-wjvj.csv \
    --data-urlencode '$select=:id,latitude,longitude,inspection_date' \
    --data-urlencode "\$where=inspection_date >= '$y-12-01' and inspection_date < '$((y+1))-12-01' and latitude between 40.45 and 40.95 and longitude between -74.30 and -73.65" \
    --data-urlencode '$limit=500000' -o "$NYC_CITY_DIR/$y.csv"
done
LC_ALL=C sort "$NYC_CITY_DIR"/*.csv | sha256sum
# 5c8f4b5d858d934ce9e9385bf90016096ec05bb31cb91d086c2d1497ff642d9b
```

The following creates billable resources. Use a fresh stage and destroy it even if the run fails. The output lists samples in reference order within each round.

```bash
export BENCH_SECRET="$(openssl rand -hex 32)"
stage="nyc-$(date +%s)"
stack=scripts/benchmarks/city-stack.ts
pnpm exec alchemy deploy --config "$stack" --stage "$stage"
export BENCH_URL="$(pnpm exec alchemy state read "YurrCityProbe/$stage/output" | jq -er .url)"
node scripts/benchmarks/run-city.ts
pnpm exec alchemy destroy --config "$stack" --stage "$stage"
unset BENCH_SECRET BENCH_URL
```

## Basin status

Alchemy provisioned a separate R2 bucket and Basin Catalog. `SHOW NAMESPACES` succeeded. Iceberg table creation failed when the catalog attempted R2 `ListObjectsV2` (HTTP 401). We stopped without requesting broader privileges. No data-backed Basin SQL timing is available. [Cloudflare documents the storage and catalog permissions](https://developers.cloudflare.com/basin-catalog/manage-catalogs/#authenticate-your-iceberg-engine).

Alchemy confirmed deletion of the Worker, D1 database, catalog and bucket. The shared state store remains.
