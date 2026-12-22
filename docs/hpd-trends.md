# Three winters of HPD building history

The [one-year HPD workflow](hpd-history.md) remains the default. For a new citywide extract, choose a fresh private directory and set `NYC_ADDRESS_DIR` to the [NYC address files](address-investigations.md#local-data-and-verification).

```sh
export NYC_HPD_DIR="$HOME/yurr-hpd-three-years"
pnpm download:hpd --years=3
pnpm replay:hpd
```

`--years=3`, `--years=4` and `--years=5` each end on November 30, 2026. The importer recognizes the length from the ordered manifest and verifies the register and every quarterly file against its expected name, schema, checksum, count and event dates. One-year files keep transform version 2 and their original snapshot IDs. Longer extracts use transform version 3. They add the original and revised correction and certification deadlines and the certification date from [HPD violations](https://data.cityofnewyork.us/d/wvxf-dwi5). All extracts omit apartment numbers, names and narratives.

## Reading the evidence

The explorer’s **Three years of HPD records** section uses a fixed period, independent of map dates. It sends this request to `POST /v1/investigations`, carrying the building’s address and HPD pins when available:

```json
{
  "city": "us-ny-nyc",
  "capability": "housing_conditions",
  "area": { "origin": { "address": "5 Spring Street, Manhattan" } },
  "period": { "fromInclusive": "2023-12-01", "toExclusive": "2026-12-01" }
}
```

Reuse the response’s `query` to pin the normalized address, address version, address point and HPD snapshot. Add `cursor: nextCursor` to that query for each subsequent page. A period outside a pinned release returns 422. The explorer keeps the original pin and shows the coverage limitation.

- `trends.winters` includes every complete December through February in the query, including zero counts. Dates are local to NYC. `trends.recurring` lists topics reported in at least two of those winters, including nonconsecutive winters. This comparison uses [reported problems](https://data.cityofnewyork.us/d/ygpa-z7cr), excludes flagged duplicates and counts combined heat and hot water reports in both topics. Reports can describe separate incidents.
- `trends.violationClasses` covers all inspection dates in the query, including warmer months. Each class has `total`, `open` and `certified` counts. The last two can overlap. Classes A, B and C carry severity labels; other codes, including I, stay separate with severity unspecified.
- In violation evidence, `violationStatus`, `currentStatus` and `statusDate` reflect the agency record at extraction. `originalCorrectByDate` and `newCorrectByDate` are deadlines. `originalCertifyByDate` and `newCertifyByDate` refer to certification deadlines. The explorer shows the revised deadline when available. `certifiedDate` records certification. A blank source date appears as `null`. Neither closure nor certification proves a repair or establishes current conditions.

## December 22, 2026 UTC verification

The 25 independently retrieved files produced HPD snapshot `918a1b0876a67c259b656741758ead158dd6707e4dbfb9aaa33706c3367a0124`. The building register had 382,666 rows. The address version was `4d3a7a116e57ae83509458e3c035cc84f118ba34d3ae40d0b4714d7a6cc2ff9b`. Preserve the private files and manifest for replay; later downloads can change.

| Source | Downloaded | Indexed | Missing usable link | Conflicting BIN |
| --- | ---: | ---: | ---: | ---: |
| Problems | 2,659,797 | 2,627,619 | 7,098 | 25,080 |
| Violations | 2,865,318 | 2,842,385 | 1,763 | 21,170 |

The multi-year replay checks the paginated evidence against a separate scan of the raw CSV rows. These independent SHA-256 reference values use sorted `kind:sourceId` lines joined by LF with no trailing newline.

| HPD building | Records | Digest |
| --- | ---: | --- |
| 81886 | 410 | `4d02b9e390fb5021b8d7d283fcb27b53cd1a6534ed44b8b74622ff3ba28809b5` |
| 421713 | 5,164 | `c1d4b523344458fc2bd34d5122b9d296d17eba24c8ff8d41d2efdda0fe815802` |
| 27768 | 247 | `89caa1078011ff22e23dd33898a4a8cfd1fc4f802d4af2f7f172e2fa86b494db` |

At 5 Spring Street (27768), the three winters had 8, 13 and 10 heat reports after duplicate exclusions. Among the 35 class C violations inspected across all three years, 6 were marked open and 24 had certification dates. At 2860 Grand Concourse (81886), winter pest reports numbered 1, 0 and 2. The 21 pages for 30-70 34th Street (421713) included no topic recurring across winters. These examples describe the pinned records only.
