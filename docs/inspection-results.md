# Nearby DOHMH inspection results

The `rodent_inspections` investigation reports the `result` field from [NYC DOHMH Rodent Inspection](https://data.cityofnewyork.us/d/p937-wjvj). Each row describes a visit. Multiple visits can involve the same site. Treatments and monitoring have their own labels. Nearby records cannot establish a current infestation at a particular address.

For a new download, set `NYC_CITY_DIR` to a **nonexistent directory outside the repository**. Retain the five CSVs and `manifest.json` together for replay.

```sh
export NYC_CITY_DIR=/tmp/opencode/my-inspection-results
node scripts/download-inspections.ts
pnpm replay:inspections
```

The downloader requests one slice per December-to-December year, sorted by `:id`, and records portal counts, SHA-256 digests and retrieval times. `importCityInspections(runtime, directory)` checks each manifest entry against the expected filename, schema, bytes and parsed count. It rejects unknown or missing labels, invalid dates or coordinates and duplicate IDs before publication. A manifest identifies a v2 download. The [frozen v1 release](inspection-releases.md) still uses its original checksums, snapshot ID and response shape.

V2 responses include `evidence[].result` and `summary.byResult`, keyed by the exact labels below. Counts cover all matching rows across pages after date and distance filtering. All eight keys are present, including zero counts. V1 omits both `result` and `summary`; treat missing data as unavailable.

## Verification on December 22, 2026

Snapshot `bd2f6296e5942455627a6bedb09f524070d552c4f6a60b266352703e6eeb9ac7` covers December 1, 2021 through November 30, 2026, NYC local time. All 1,109,871 tuples of ID, latitude, longitude and inspection timestamp matched the frozen extract. Both releases passed all 15 spatial reference cases across 56 pages each. The new extract's result counts matched a separate portal query:

| DOHMH result | Rows |
| --- | ---: |
| Passed | 613,415 |
| Failed for Rat Activity | 198,827 |
| Bait applied | 146,132 |
| Failed for Rat Activity and Other Reason | 64,232 |
| Failed for Other Reason | 62,065 |
| Stoppage done | 13,592 |
| Monitoring visit | 11,221 |
| Cleanup done | 387 |

```sh
curl -fsSG https://data.cityofnewyork.us/resource/p937-wjvj.csv \
  --data-urlencode '$select=result,count(*)' \
  --data-urlencode '$group=result' \
  --data-urlencode "\$where=inspection_date >= '2021-12-01' and inspection_date < '2026-12-01' and latitude between 40.45 and 40.95 and longitude between -74.3 and -73.65"
```

The portal can revise historical records. A fresh download has new retrieval timestamps and therefore a new snapshot ID. The replay command checks the frozen spatial references; investigate differences before relying on a later release.
