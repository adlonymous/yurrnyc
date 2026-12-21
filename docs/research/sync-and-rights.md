# Synchronization and reuse review

Research date: December 21, 2026. This is a proposed ingestion policy based on live probes. No production imports or redistribution approvals have occurred.

## Event dates miss updates

All nine profiled Socrata tables exposed `:id`, `:created_at`, and `:updated_at`. The [measurements](../../catalog/research/nyc-update-probes.json) count rows still present with a portal update since December 14 UTC, as of the December 21 live reads.

| Source | Recently updated rows | Of those, event before 2026 |
| --- | ---: | ---: |
| HPD violations | 145,934 | 51,731 |
| HPD problems | 72,065 | 540 |
| Rodent inspections | 4,081 | 18 |
| 311 requests | 216,195 | 13,058 |

To repeat, request `$select=count(*)` with `$where=:updated_at >= '2026-12-14T00:00:00Z'`. Repeat with `AND <eventField> < '2026-01-01'` for the second column. These are moving counts; they cannot reconstruct deleted rows or the original observation cutoff. Portal rewrites and new backfills can both affect them.

### Fixed-window pagination test

The [second probe](../../catalog/research/nyc-sync-window.json) adds an exclusive end of December 21 at 00:00 UTC. It excludes the partial day included in the first table. These are observations of surviving rows, not a change log.

| Source | Updated in window | Portal row created before window | Distinct update times | Largest tied batch |
| --- | ---: | ---: | ---: | ---: |
| HPD violations | 63,442 | 63,442 | 6 | 29,101 |
| HPD problems | 29,604 | 28,852 | 7 | 6,103 |
| Rodent inspections | 4,072 | 0 | 7 | 942 |
| 311 requests | 92,598 | 80,863 | 15 | 16,248 |

For the same bounded `:updated_at` filter, compare `:created_at` to the window start and each event field to January 1, 2026. Group by `:updated_at` to measure ties. All 22,253 pre-2026 violation events in this window had existing portal rows. All 18 pre-2026 rodent events had newly created portal rows. Neither event dates nor row creation dates alone capture both patterns.

At `2026-12-16T16:07:07.293Z`, query `wvxf-dwi5` for `:id,violationid` ordered by `:id`. A single 50,000-limit read matched six 5,000-limit pages using `:id > '<last ID>'` within that timestamp. All 29,101 portal IDs were distinct. Advancing past the timestamp after page one would have skipped 24,101 rows.

Checkpoint the timestamp **and** the last successfully persisted ID. Resume on a later timestamp or the same timestamp with a greater ID. This test establishes ordering within a tied batch; it does not establish ID stability across replacement imports or detect deletions. Replay against the live portal may change as records receive newer updates.

### Proposed ingestion checks

1. Start with complete, versioned geography and registration releases. Compare identifiers, geometry, row counts and content checksums. Investigate stale feeds separately from zero recent updates.
2. For daily event tables, test a bounded `:updated_at` window ordered by `:updated_at, :id`. Overlap windows, verify equal-timestamp pagination, and advance the checkpoint only after validation and publication. Preserve agency keys separately from portal row IDs.
3. Compare incremental results with a second complete release. Detect deletions, ID churn, backdated changes and bulk replacements before trusting a cursor. Rebuild when stable record identity fails. Keep rodent cases separate from individual inspections.
4. Reconcile record IDs and aggregate counts on both paths. Retain the previous published snapshot if validation fails. Two independent full releases are still needed to test this.

## Source rights

| Scope | Evidence and action |
| --- | --- |
| NYC public datasets | [NYC Administrative Code §23-502](https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCadmin/0-0-0-204577) provides broad reuse for covered datasets and allows requirements to identify source, version and modifications. Preserve all three. The [city terms page](https://www.nyc.gov/home/terms-of-use.page) returned 403 here. Confirm applicable portal notices and external attachments before publication. |
| NY State / MTA | [Open NY terms](https://data.ny.gov/api/views/77gx-ii52/files/ef0c1840-ad54-4240-92fd-6397c49fde46?filename=OPEN-NY_20Terms_20of_20Use.pdf) and [MTA developer terms](https://www.mta.info/developers/terms-and-conditions) have different scopes. Verify the specific station dataset and feed terms. Avoid implying endorsement or importing branded maps and logos without clearance. |
| OpenStreetMap | Follow [OSM attribution and ODbL requirements](https://www.openstreetmap.org/copyright). Keep provenance separable and review derivative database obligations before distributing joins or tiles. |
| Hosted geocoders, RGB PDFs, Parks directory | Review service limits, retention, caching and publication separately from catalog metadata. An accessible endpoint is insufficient evidence for resale rights. |

Default to private research until the applicable review is recorded. Exclude apartment identifiers, personal contact data, license plates, and private query histories from public research artifacts. Record any limits on commercial use and replay in the eventual provider contract.
