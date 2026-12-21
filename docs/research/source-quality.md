# Source quality findings

Observed 2026-12-21. [Dataset profiles and measurement method](../../catalog/README.md) include original field types, sample counts, and API URLs.

## Identity and housing

- `uf93-f8nk` advertises weekly updates; its metadata reported July 7, 2026 as the last row update. Check the [OTI address layer](https://nycmaps-nyc.hub.arcgis.com/datasets/nyc::address-point/about) before relying on it for new buildings.
- `5zhs-2jue` supplies multipolygon footprints. `64uk-42ks` exposes `geom` as text. Verify geometry encoding or obtain MapPLUTO polygons before computing tax lot intersections.
- The [HPD problem dictionary](https://data.cityofnewyork.us/api/views/ygpa-z7cr) distinguishes `problem_id`, `complaint_id`, `building_id`, and `unique_key` (311). Count each entity separately. Audit `problem_duplicate_flag` and avoid adding HPD and 311 totals together. Verify overlap before linking.
- The [violations table](https://data.cityofnewyork.us/api/views/wvxf-dwi5) exposes `violationid`, `buildingid`, and multiple status dates. Three inspection dates precede 1900; the minimum starts with year `0217`. Retain suspect values for review and exclude them from unqualified trends.
- Registration ID repeated once in the first 200 sorted registration rows. Verify how multiple buildings and registration contacts relate before collapsing records. Avoid exposing private contact fields.

## Sanitation and complaints

The [rodent inspection dictionary](https://data.cityofnewyork.us/api/views/p937-wjvj) describes `job_id` as a case identifier. It repeats 41 times beyond first occurrences in the 200-row sample. Deduplicating on this field could discard visits. Thirteen inspection timestamps were on or after December 22, 2026, with an extreme date in 2045. Validate event keys, result vocabulary, and plausible dates before reporting trends.

In 200 sampled [311 requests](https://data.cityofnewyork.us/api/views/erm2-nwe9), 13 lacked a BBL and 11 lacked latitude and longitude. Report spatial exclusions. This source starts in 2020; [2010–2019](https://data.cityofnewyork.us/d/76ig-c548) is a separate discovery lead.

## Parks and parking

The [athletic facility dictionary](https://data.cityofnewyork.us/api/views/qnem-b8re) defines `basketball` as permit eligibility. Of [2,024 records with primary sport BKB](https://data.cityofnewyork.us/resource/qnem-b8re.json?$select=basketball,count%28%2A%29&primary_sport=BKB&$group=basketball), 524 had `basketball=false`. A permit filter would omit these. Confirm the sport codebook and compare park IDs with the [578-entry court directory](https://www.nycgovparks.org/bigapps/DPR_Basketball_001.json). The directory allows missing court counts. Neither source verifies playable condition.

Parking signs include historical records. Confirm effective dates, curb direction, exceptions, and street segments before inferring restrictions. Meter status and tickets do not establish occupancy. Aggregate enforcement observations without retaining vehicle identifiers.

## Proposed refresh tests

1. Compare two complete geography and registration releases for changed IDs, missing rows, and retired records.
2. For daily event tables, measure backfills and edits to old records. Test any proposed update cursor against full snapshot differences; event date alone misses corrections.
3. Reconcile historical and current NYPD extracts at year boundaries. Validate geographic precision before exposing point locations.
4. Confirm publisher terms, release coverage, and anonymization requirements before retaining samples or publishing derived layers. Re-profile other domains beyond metadata and counts.
