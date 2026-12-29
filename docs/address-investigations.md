# NYC address investigations

The address overview uses the resolved point to look up a [2020 Neighborhood Tabulation Area](https://data.cityofnewyork.us/d/9nt8-h7nd) in a local NYC Planning boundary file. These statistical areas can differ from informal neighborhood names. `node scripts/build-neighborhood-areas.ts` regenerates the compressed file from the pinned GeoJSON download; pass a local copy as the first argument for offline builds. The generator rejects changed source bytes. Building age is approximate and based on the current year and the lot's recorded construction year.

Nearby shows the two nearest mapped destinations in each category within 500 meters, with straight-line distances. The subway preview uses the closest entrance per station ID; expanding shows individual entrances. Opening a category adds its points to the map. Nearby laundry describes businesses only. The separately adjustable 100, 250 or 500 meter radius applies to neighborhood reports and the additional map layers. It never changes the building's HPD history.

`POST /v1/investigations` accepts a street address and borough in place of coordinates. Include a ZIP when available. The Worker looks up a versioned NYC AddressPoint, joins Building Footprints by exact BIN, then applies the [inspection query](inspection-releases.md) around the selected point.

```sh
curl http://127.0.0.1:8787/v1/investigations \
  -H 'Content-Type: application/json' \
  -d '{
    "city":"us-ny-nyc",
    "capability":"rodent_inspections",
    "area":{"origin":{"address":"1295 Amsterdam Avenue, Manhattan, NY 10027"},"radiusMeters":250},
    "period":{"fromInclusive":"2021-12-01","toExclusive":"2026-12-01"}
  }'
```

In the verified releases this returned BIN `1084093`, address point `1050505`, parcel `1019640001` and 1,271 nearby inspections. Nearby records cannot establish a finding at this building. AddressPoint coordinates can differ from the NYCHA reference coordinates even for the same BIN.

`resolution` includes the location, ZIP, BIN, footprint IDs, physical `baseBbl`, `mapPlutoBbl` and source metadata. Each BBL comes from a footprint; this query does not verify current ownership or attach other buildings on that lot. Missing footprint links remain empty. Save the returned `query` to pin both the inspection snapshot and address version. For pagination, add `cursor` from `nextCursor` to that query.

## Matching rules

`GET /v1/addresses?q=…` suggests up to eight selectable addresses from the local NYC release. Start with two characters of a house number or street. Add a comma and borough to narrow results. Number-only queries prefer exact numbers, then try a prefix when no exact matches exist. Street-only searches use the `address_by_street` expression index from migration `0008_address_street.sql`. Apply it before serving autocomplete against an older database.

On a miss, street names with at least four consecutive letters can match one letter insertion, deletion, substitution or adjacent transposition among nearby index entries. This bounded search can miss corrections. It never corrects a house number or a numbered street. Choosing an option submits its canonical address, version and point ID. Submitting the typed text without a selection still uses exact resolution.

- Preserve Queens hyphens, letter suffixes and fractions. Recognize common street types, numbered ordinals and a small set of borough-specific aliases. A trailing `Apt 6`, `Unit 6` or `#6` before the borough is discarded. Matches identify buildings or entrances, never units.
- Require a borough after a comma. Invalid format returns 400. Missing matches and ZIP conflicts return 404. A placeholder or missing BIN returns 422. Without an address release the API returns 503.
- `4 Garden St, Staten Island` has conflicting BINs. A 409 response supplies `candidates` and `addressVersion`. Resubmit the original `area.origin.address` with `addressVersion` and the chosen `addressPointId` inside `area.origin`. A unique unsuffixed point can resolve automatically when all variants agree on the BIN. No external geocoder runs during lookup or replay.

## Optional PAD and GeoSearch supplements

For a new release run these steps after `pnpm download:addresses` and before importing. Use a private source directory. `prepare:pad` requires Python 3 and checks the downloaded ZIP against the reviewed 26C digest. Review the schema and update the pin on a publisher refresh. Do not replace files in approved releases.

```sh
curl -fL 'https://data.cityofnewyork.us/download/bc8t-ecyu/application%2Fzip' -o "$NYC_ADDRESS_DIR/pad.zip"
pnpm prepare:pad "$NYC_ADDRESS_DIR/pad.zip" "$NYC_ADDRESS_DIR/pad26c.csv.gz"
# Optional: only send approved public addresses to NYC Planning.
pnpm download:geosearch catalog/evaluation/listings.json "$NYC_ADDRESS_DIR/geosearch.json"
```

`importNycAddresses` detects these files during local and staging preparation. The automatic refresh retains its original two-source behavior. The [PAD address file](https://data.cityofnewyork.us/d/bc8t-ecyu) supplies single addresses, vanity addresses and bounded ranges with matching parity and Queens prefixes. The importer reserves every existing address key, including ambiguous and suffixed keys. Conflicting PAD aliases are withheld. Existing entrance choices still require explicit selection. Supplemental rows do not establish that an apartment, entrance or exact street number exists.

The optional [GeoSearch](https://geosearch.planninglabs.nyc/) job accepts a JSON array of `{ "address": "..." }` records. Only submitted public addresses receive this supplemental coverage. Never feed it renter searches, notes or private listings. It filters on street, number, borough, suffix, supplied ZIP, valid BIN, lot and coordinates. GeoSearch-only aliases require footprint corroboration. Where PAD and GeoSearch agree on building, block and ZIP but differ on lot, both lot claims remain in `resolution.alias`; property investigations use independent footprint links.

The Worker returns `resolution.method` (`address_point`, `pad` or `geosearch`). Alias coordinates use the first indexed point for the same BIN, or a validated GeoSearch point when no local point exists. Distances use that approximate origin. Numeric alias IDs beginning `9900000000` are internal release-local replay keys. Neither the raw ID nor the location establishes an entrance. The manifest pins both supplemental inputs by SHA-256. Previously shared views retain the original release.

[Geoservice Function 1B](https://geoservice.planning.nyc.gov/Function1B) is a separate, key-required comparison pending credentials. Its street interpolation and tax-lot centroid should not be interpreted as an entrance.

## Local data and verification

Set `NYC_CITY_DIR` to the [original inspection files](inspection-releases.md). Choose a **new**, private directory for the two public NYC extracts:

```sh
export NYC_ADDRESS_DIR="$HOME/yurr-addresses"
pnpm download:addresses
pnpm replay:addresses
pnpm dev
```

The downloader retrieves [AddressPoint](https://data.cityofnewyork.us/d/uf93-f8nk) and [Building Footprints](https://data.cityofnewyork.us/d/5zhs-2jue). Each local runtime archives both CSVs in ephemeral R2 and builds a D1 index in batches before publishing a manifest. This offline import holds citywide extracts in Node memory. Input row counts are checked against the verified release; review changes before updating the expected counts. File hashes and the transformation version identify a release.

On December 22, 2026 UTC, the local run indexed 966,557 of 967,871 address rows against 1,082,840 footprint rows. The 1,314 exclusions include invalid geometry, unsupported address formats and duplicate point IDs. Both occurrences of `5217738` were excluded because the source supplied different BINs. Address version: `4d3a7a116e57ae83509458e3c035cc84f118ba34d3ae40d0b4714d7a6cc2ff9b`.

All 50 [NYCHA cases](../catalog/research/nyc-residential-geosearch.csv) matched the expected BIN and at least one footprint BBL. All 100 [AddressPoint cases](../catalog/research/nyc-geosearch.csv) matched their point and BIN after restoring [nine suffixes](../catalog/research/nyc-geosearch-suffixes.csv) and explicitly selecting two ambiguous points. All 150 first pages replayed identically. These cases informed alias handling and do not estimate accuracy on unseen rental listings.
