# NYC rental investigation benchmark

Run `pnpm evaluate` at the repository root. The build and replay use a temporary local Worker, D1 and R2. No live data, LLM or credentials are needed after dependency installation. `coverage/investigations.json` includes the expanded prompts, query IDs, expected citations, mismatches, unresolved listings and proposed follow-ups for unsupported questions.

## What the sample represents

On December 22, 2026 we sampled 100 historical NYC Housing Connect rental advertisements from [HPD's building table](https://data.cityofnewyork.us/d/nibs-na6y). Open `https://housingconnect.nyc.gov/PublicWeb/details/<lottery>` with the ID from `listings.json` for the advertisement. A case represents one advertised building per lottery, with a distinct BIN. Advertisements may cover several buildings or waiting lists. Availability, eligibility, individual units and market-rate listings are outside this benchmark.

Selection uses descending lottery ID within construction type and borough, requiring a positive advertised rent and agreement between the advertised HPD building ID and a unique register link for the BIN. This favors well-linked buildings. The resolver receives only the advertised street address and borough with a pinned address release. We ran the same 100 addresses against the full local citywide database to check the initial address baseline.

| Borough | Listings | Exact building matches |
| --- | ---: | ---: |
| Bronx | 24 | 21 |
| Brooklyn | 24 | 19 |
| Manhattan | 24 | 17 |
| Queens | 24 | 20 |
| Staten Island | 4 | 4 |

68 are new construction and 32 are preservation listings. The minimum advertised monthly rent was below $1,000 for 21, $1,000–1,999 for 32, and at least $2,000 for 47. Rent fields preserve positive `actualRent` extrema across the advertisement. Lottery 5039 has a suspicious $28,147 maximum. Treat rents as sampling metadata only.

## Resolver comparison

The table above is the AddressPoint baseline. `pnpm evaluate` also imports a PAD-only supplement and a combined release. On this cohort AddressPoint resolved 81, PAD extended that to 91, and the frozen GeoSearch responses for these 100 public queries extended it to 98. The combined run returned no wrong BINs. Its two misses were lottery 7574 (placeholder GeoSearch BIN) and 5105 (Queens address with a Brooklyn fallback). The independent GeoSearch comparison matched 96, returned two conflicting BINs (7630 and 7517) and declined two. Review `comparisons` in the report before changing precedence.

These are regression cases. GeoSearch is precomputed for this sample; the 98% result does not measure coverage on unseen listings. The full citywide PAD index was checked separately against the same addresses. PAD and GeoSearch share a data source.

## How to read a run

- `registry.json` records product scope for all 14 [catalog capabilities](../capabilities/nyc.json). Availability is a scope declaration. This suite tests building resolution and HPD answers; the other domains have no positive coverage here.
- `questions.json` expands seven HPD topics × six count/latest phrasings × five date instructions into 210 prompts per listing. The selected-period case retains September–November 2026; the explicit three-month case requests that same interval. Dates end December 1, 2026 exclusive. These correlated checks exercise phrasing, dates and source filters. They are not independent renter interviews.
- The Worker imports the raw slices with production importers. A separate CSV calculation checks counts, most recent dates and exact source ID sets. Distinct complaints can cite several problem rows. Flagged duplicates stay in complaint evidence and are excluded from topic counts. An open violation is a snapshot status. Zero matching rows do not establish healthy conditions.
- Each of eight [known gaps](../gaps/nyc.json) has five additional prompts tested once with no prior subject. We check that the planner declines them, without grading the explanation.
- A known exact-address miss blocks 210 checks. New misses, wrong buildings, changed release IDs, answer or citation mismatches, accepted gap prompts and local Worker page p95 above 100 ms fail CI. This initial latency budget covers local dispatch through JSON decoding, excluding imports and browser work. Remove resolved IDs from `baseline.json` after verifying fixes. Review changed input digests before updating the release pins.

## Refreshing fixtures

The committed data is the replay source. For a new cohort, download `https://data.cityofnewyork.us/resource/nibs-na6y.json?$limit=50000` (original SHA-256 `b3cd9264e659ccc75f30b657b3d6dee9a99ee671a7f2041c8791176d20f60f59`). Use fresh AddressPoint, footprint and three-year HPD extracts from the existing import pipeline. The first command reads the public Housing Connect advertisement endpoint; upstream data can change. Run in a clean checkout and review the resulting diff.

```sh
python3 scripts/benchmarks/sample-lotteries.py buildings.json "$NYC_HPD_DIR/kj4p-ruqc-register.csv"
python3 scripts/benchmarks/slice-investigations.py "$NYC_ADDRESS_DIR" "$NYC_HPD_DIR"
pnpm prepare:pad "$NYC_ADDRESS_DIR/pad.zip" /tmp/pad26c.csv.gz catalog/evaluation/listings.json
pnpm download:geosearch catalog/evaluation/listings.json /tmp/geosearch.json
```

Use the [reviewed PAD archive](../../docs/address-investigations.md#optional-pad-and-geosearch-supplements). Compare the two new supplements before replacing their counterparts in `sources/`. The slice retains address points with a sampled BIN or a matching borough and house number, PAD rows for the sample's house numbers, sampled footprints and register entries, and the final year of HPD problems and violations. It uses the one-year HPD schema without certification fields. Recheck ambiguous addresses against the full index before promoting a new baseline. Source IDs in file names refer to NYC Open Data. No apartment numbers, applicant data or complaint narratives are required.
