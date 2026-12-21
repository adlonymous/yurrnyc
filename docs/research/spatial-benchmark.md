# Spatial benchmark: five NYC residential origins

**Purpose:** Check exact radius membership before comparing Cloudflare performance. This is an offline correctness baseline, not a deployment or latency result.

## Frozen inputs and expected results

Use [weighted points](../../catalog/research/nyc-spatial-points.csv) with the [origin coordinates and expectations](../../catalog/research/nyc-spatial-reference.json). Each origin is the first sampled [NYCHA address](../../catalog/research/nyc-residential-geosearch.csv) in its borough with matching BIN and BBL and multiple NYCHA buildings on the lot. Use the NYCHA point, not a newly geocoded centroid.

The fixture represents 14,101 candidate **source rows** in 2,082 origin/coordinate groups. It measures spatial selection, not the number of distinct inspections, rat sightings, or affected apartments.

| Origin BIN | Borough | 100 m | 250 m | 500 m |
| --- | --- | ---: | ---: | ---: |
| 2092801 | Bronx | 11 | 154 | 1,826 |
| 3324189 | Brooklyn | 12 | 30 | 172 |
| 1084093 | Manhattan | 156 | 1,271 | 7,192 |
| 4440734 | Queens | 0 | 55 | 269 |
| 5109510 | Staten Island | 0 | 8 | 81 |

1. Partition the CSV by `origin_bin`. Feed only the origin, candidate coordinates, and radius to the implementation under test. Keep `wgs84_meters` hidden from it.
2. For each radius, compare the returned coordinate set with every reference point whose `wgs84_meters <= radius`. Sum `row_count` over selected coordinates. Both set and weighted total must match. Include zero-result cases.
3. Reference distances use GeographicLib 2.1 WGS84 inverse geodesics in meters. The CSV rounds to six decimal places; the closest observed boundary gap exceeds 7 mm. Add synthetic exact-boundary tests separately.

### Why the distance model matters

A comparison using haversine with mean Earth radius 6,371,008.8 m disagreed on four cases. It added seven rows in Queens at 100 m, added ten and eleven rows in Manhattan at 250 and 500 m, and missed one Bronx row at 500 m. Use WGS84 as the benchmark reference and test candidate retrieval for false exclusions before applying the final predicate.

## Live reconstruction

On December 21, 2026, query [DOHMH Rodent Inspection](https://data.cityofnewyork.us/d/p937-wjvj) for `:id,latitude,longitude,inspection_date,result` using each saved `where` expression and a 50,000-row limit. The five-year window is December 1, 2021 inclusive through December 1, 2026 exclusive on source date values. The box extends 0.005° latitude and 0.0065° longitude on either side of the origin, covering 500 m at these NYC latitudes.

Each response matched a separate `count(*)` and had unique portal row IDs. The JSON includes candidate and matching ID digests. Compare candidate digests before interpreting live replay differences. The CSV intentionally omits record IDs, dates, results and case details; it supports coordinate membership checks only. Use a permitted versioned snapshot for full evidence, temporal, and record-ID tests. Never treat a portal row ID as a permanent agency event key.

Phase 0.3 should separately measure cold and warm latency, storage reads, cost, and memory against realistic ungrouped data. The compressed fixture alone cannot predict those costs.
