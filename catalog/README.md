# NYC research catalog

Checked **2026-12-21**. These files describe source evidence and candidate capabilities. No datasets have been ingested into a serving system.

| Inventory | Evidence |
| --- | --- |
| [Providers](providers/sources.json) | Access paths and rights review notes for six providers |
| [NYC and NY State Socrata tables](datasets/nyc-socrata.json) | 30 live metadata responses and row counts; nine small row profiles |
| [External sources](datasets/nyc-external.json) | Five sources, each with its own verification level |
| [Capabilities](capabilities/nyc.json) | 14 questions or domains mapped to candidate dataset IDs |
| [Gaps](gaps/nyc.json) | Eight unmet requirements and possible ways to investigate them |
| [Address join evidence](research/nyc-address-joins.csv) | 100 address points with matched identifiers and event presence flags |
| [Free-text queries](research/nyc-geosearch.csv) and [suffix retests](research/nyc-geosearch-suffixes.csv) | Ranked GeoSearch results for 100 address points and nine corrected inputs |
| [Unmatched building audit](research/nyc-hpd-unmatched.csv) | Lot and event checks for all 46 missing HPD matches |
| [Update probes](research/nyc-update-probes.json) | Recent portal row updates and older event counts for sync planning |
| [Residential geocoding](research/nyc-residential-geosearch.csv) | 50 addresses checked against NYCHA building and lot references |
| [Bounded sync probe](research/nyc-sync-window.json) | Existing rows, older events, timestamp ties and pagination replay |
| [Spatial points](research/nyc-spatial-points.csv) and [reference results](research/nyc-spatial-reference.json) | Five origins, 15 radius cases and independently computed WGS84 distances. See the [benchmark protocol](../docs/research/spatial-benchmark.md). |
| [Spatial benchmark observations](research/nyc-spatial-benchmark.csv) | Local and hosted interleaved timings, reads and distance checks. [Method and conclusions](../docs/research/cloudflare-spatial-results.md). |

## Reading a source profile

Follow `capabilities[].sources` to dataset `id`, then `provider` to its access and rights notes. Gap records refer to capability IDs. IDs are scoped to this research catalog. All profiles belong to `us-ny-nyc`, including sources with wider geographic coverage.

For Socrata, `metadata` links to the publisher's column dictionary and attachments. `schema` contains API field names and data types, excluding platform-computed region columns. `rowsUpdatedUTC` is portal metadata, `cadence` is the declared schedule where found, and `checked` is the research date. Nulls indicate information not captured. None guarantees freshness.

### Reproducing the measurements

Send GET requests to each `api` URL with these SoQL query parameters:

| Measurement | Parameters |
| --- | --- |
| `rows` | `$select=count(*)` |
| `sample` where present | `$order=<sample.order>&$limit=200` |
| `range` where present | `$select=min(<field>) as first,max(<field>) as last` |

`missingKey` counts absent order fields. `repeatedKey` counts occurrences beyond the first among present values. An order field is a candidate for profiling, not proof of uniqueness. `missing` counts absent, null, or empty selected fields. JSON bytes are measured after HTTP decompression. Projected decimal MB = sample bytes × row count ÷ sample size ÷ 1,000,000. The nine projections total about 61 GB; this is a rough JSON transfer-size baseline with no compression, indexes, history, or storage overhead modeled.

Requests were independent live reads. Counts can change, tied rows may reorder, and the first 200 sorted rows are biased. Raw samples containing apartment, owner, or contact details were excluded from this repository.

## Before ingestion

See [geographic joins](../docs/research/geography.md), [address resolution](../docs/research/address-resolution.md), [source quality](../docs/research/source-quality.md), and [sync and rights review](../docs/research/sync-and-rights.md). Remaining checks include redistribution and retention terms by publisher, sensitivity review, stable row identity, deletion behavior, and geographic precision.
