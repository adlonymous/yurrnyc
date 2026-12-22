# HPD housing conditions by building

Use `housing_conditions` with an [NYC address](address-investigations.md). The API rejects radius filters for building history. The first release covers December 1, 2025 through November 30, 2026, using local receipt dates for problems and inspection dates for violations.

```sh
curl http://127.0.0.1:8787/v1/investigations \
  -H 'Content-Type: application/json' \
  -d '{
    "city":"us-ny-nyc",
    "capability":"housing_conditions",
    "area":{"origin":{"address":"2860 Grand Concourse, Bronx"}},
    "period":{"fromInclusive":"2025-12-01","toExclusive":"2026-12-01"}
  }'
```

## Reading the results

- `resolution` records the address point, BIN, footprint references, HPD building ID, register status and full-release count of excluded records with conflicting BINs for that HPD ID. A missing or ambiguous HPD link returns 422. A shared parcel never supplies a building link.
- `summary.complaints` counts distinct complaint IDs in the [HPD problem records](https://data.cityofnewyork.us/d/ygpa-z7cr). One complaint can include several problems. `problems` includes flagged duplicates; `flaggedDuplicates` reports their number. Reports alone cannot establish the condition.
- `reportedProblems` excludes flagged duplicates. Heat includes no heat, combined loss of heat and hot water, and heat on in summer. Hot water includes no hot water, combined loss and scalding hot water, including records filed under plumbing. A combined report counts in both topics. Mold and pests use the source minor category.
- `violations` counts [HPD violations](https://data.cityofnewyork.us/d/wvxf-dwi5). `openViolations` uses `violationstatus=Open` when each file was retrieved. It excludes violations inspected before the selected period. This cannot reconstruct historical open status or establish whether a condition persists today.
- `total` is the number of problem and violation evidence rows. Each row preserves the agency ID, date, kind and source status fields. IDs are unique within a kind. Pages contain up to 250 records, newest first. POST the returned `query` with `cursor` set to `nextCursor` until null. This pins both the address release and HPD snapshot. The Worker reprocesses the building's full year on each page.

## Local replay

Set `NYC_ADDRESS_DIR` to the [downloaded address files](address-investigations.md#local-data-and-verification). Choose a fresh private directory for HPD. The rodent extract is optional.

```sh
export NYC_HPD_DIR="$HOME/yurr-hpd"
pnpm download:hpd
pnpm replay:hpd
pnpm dev
```

The downloader fetches the [building register](https://data.cityofnewyork.us/d/kj4p-ruqc) and four complete quarterly extracts per event source. It omits unit numbers and free-text narratives. Each file has its own retrieval time, count and SHA-256 digest. The publisher validates these files, archives them in local R2, and stages D1 records before publishing a manifest. This is a full local batch import. It uses Node memory and ephemeral Miniflare storage. The nine downloads are independent reads and can span source updates.

### December 22, 2026 UTC verification

Snapshot `6c221f4ae29feed30cdf51267a4c8a981f2d0e34f8d48eae977286b2223e5f4f` used 382,666 register records, including 363,693 with usable BINs. There were 4,023 BINs with multiple register entries. The query requires exactly one match, including inactive entries in that check.

| Source | Downloaded | Indexed | Missing usable link | Conflicting BIN |
| --- | ---: | ---: | ---: | ---: |
| Problems | 1,010,904 | 996,187 | 2,356 | 12,361 |
| Violations | 953,457 | 943,682 | 666 | 9,109 |

The index includes 1,189 problems and 886 violations with a blank event BIN joined via HPD building ID. A nonempty event BIN must agree with the register. The API refuses to attribute records to a particular building when the address link is ambiguous.

`pnpm replay:hpd` checks the evidence IDs against independent CSV scans for HPD buildings `81886` and `421713`. Hash input is sorted `kind:sourceId` strings joined by LF without trailing LF. At 2860 Grand Concourse, the reference has 28 complaints, 81 problems, two duplicate flags and 75 violations, 56 marked open. At 30-70 34th Street, Queens, the reference spans 5,015 records over 21 pages. Live downloads may drift; preserve original files for repeatability and independently review changed results. CI runs synthetic tests without network access.
