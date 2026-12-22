# NYC 311 neighborhood requests

`POST /v1/investigations` accepts `service_requests` for a coordinate or a [resolved street address](address-investigations.md). The initial extract covers requests created from December 1, 2025 through November 30, 2026, in NYC local time. Use an integer radius of 100–500 meters. The WGS84 boundary is inclusive.

```sh
curl http://127.0.0.1:8787/v1/investigations \
  -H 'Content-Type: application/json' \
  -d '{
    "city":"us-ny-nyc",
    "capability":"service_requests",
    "area":{"origin":{"latitude":40.811374,"longitude":-73.957138},"radiusMeters":250},
    "period":{"fromInclusive":"2025-12-01","toExclusive":"2026-12-01"}
  }'
```

This coordinate returned 610 requests: 430 noise, 133 illegal parking, 25 sanitation and 22 street conditions. Add a top-level `"topic":"noise"` to restrict both the summary and evidence. The [agency and complaint-type list](../apps/api/src/service-requests.ts) defines the four topics:

- `noise`: NYPD noise categories, DEP noise and EDC helicopter noise.
- `illegal_parking`: NYPD Illegal Parking. This does not measure parking supply, availability or enforcement.
- `sanitation`: selected DSNY reports about dirty conditions, dumping, missed collection, disposal, litter baskets, dumpsters and sweeping.
- `street_conditions`: DOT street and sidewalk conditions.

Each `sourceId` is one [311 unique key](https://data.cityofnewyork.us/d/erm2-nwe9). Several requests can concern the same incident. Locations reflect the source coordinates. A nearby report cannot establish a condition at an apartment. `status` is the value observed during extraction. For the next 250 records, send the returned `query` with `cursor` set to `nextCursor` until null. The query pins the data release, topic and any address selection.

## Coverage and overlap

The December 22, 2026 UTC run selected 1,733,710 records. It excluded 54,128 with missing or out-of-bounds coordinates, indexing 1,679,582 across 12,372 D1 parts. One coordinate had 29,779 requests in a single quarter. Parts contain up to 3,000 requests, preserving distinct IDs even at identical coordinates and timestamps.

The selection excludes HPD as an agency. The importer also removes any selected ID found among the 921,524 non-null 311 keys on [HPD problems](https://data.cityofnewyork.us/d/ygpa-z7cr) received in the same year. This run found zero matching keys. Unkeyed reports, different reporting dates and multiple IDs for one incident limit this check. Keep housing and neighborhood counts separate.

## Local replay

```sh
export NYC_311_DIR="$HOME/yurr-311"
pnpm download:311
pnpm replay:311
pnpm dev
```

Choose a new private directory. The downloader captures quarterly files with counts, checksums and retrieval times. Each local run uses ephemeral Miniflare D1 and R2. Set `NYC_ADDRESS_DIR` as well for street input. No HPD history import is required. The CSV files exclude street addresses, narratives and contact details.

The verified snapshot was `678cb6c37d7aa500f94c5bd1429936572ebdfacc7485ce880733ecba0c247448`. The [reference cases](../catalog/research/nyc-311-reference.json) cover the five benchmark origins and three radii. Replay checks every page, topic counts and SHA-256 digests of sorted source IDs joined by LF. All 15 cases passed across 79 pages. To compare a later release, run `python scripts/reference-311.py` with Python GeographicLib 2.1 and `NYC_311_DIR` set. The independent calculation scans the downloaded rows directly. Review source drift before changing the saved expectations.
