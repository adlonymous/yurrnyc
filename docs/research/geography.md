# NYC address-to-event join study

**Observed 2026-12-21.** Can an existing city address point lead to a building, a lot, and housing records? This exercise starts with structured address points. It does not measure success parsing arbitrary listing text.

## Reproduce one address

These links query public records directly and may change with future refreshes.

1. [10 Jay St, Brooklyn](https://data.cityofnewyork.us/resource/uf93-f8nk.json?boroughcode=3&house_number=10&full_street_name=JAY%20ST&$select=addresspointid,bin) returned address point `3000002` and BIN `3000002`. Their equal values are coincidental. [21 John St](https://data.cityofnewyork.us/resource/uf93-f8nk.json?addresspointid=3000003&$select=house_number,full_street_name,bin) shares that BIN.
2. [Footprint by BIN](https://data.cityofnewyork.us/resource/5zhs-2jue.json?bin=3000002&$select=doitt_id,base_bbl,mappluto_bbl) returned footprint `503953` and both lot references `3000010050`.
3. [PLUTO by BBL](https://data.cityofnewyork.us/resource/64uk-42ks.json?bbl=3000010050&$select=bbl,address,numbldgs,version) returned `10 JAY STREET`, version `26v3`. Normalize the integral decimal `3000010050.00000000` to a ten-character lot identifier.
4. [HPD building by BIN](https://data.cityofnewyork.us/resource/kj4p-ruqc.json?bin=3000002&$select=buildingid,bin,block,lot,recordstatus) returned active building `316596`.
5. [Problem by HPD building ID](https://data.cityofnewyork.us/resource/ygpa-z7cr.json?building_id=316596&problem_id=6077151&$select=problem_id,complaint_id,received_date,bin,bbl,unique_key) returned problem `6077151`, complaint `3412202`, received July 25, 2006. This historical report cannot establish current conditions. Its service request key predates the cataloged 2020+ 311 table.

## Sample and results

For each borough code 1–5, query `uf93-f8nk` ordered by `addresspointid`, five rows at offsets 0, 20000, 40000, and 60000. [Example first batch](https://data.cityofnewyork.us/resource/uf93-f8nk.json?boroughcode=3&$select=addresspointid,boroughcode,bin&$order=addresspointid&$offset=0&$limit=5). Reuse the [saved IDs](../../catalog/research/nyc-address-joins.csv) to keep the sample fixed as source rows change.

Look up every matching footprint and HPD building by exact BIN. Compare footprint `mappluto_bbl` with PLUTO `bbl` as integral identifiers. For matched HPD IDs, test existence in `wvxf-dwi5.buildingid` and `ygpa-z7cr.building_id` across all dates. No fuzzy matches, status filters, or inferred parcel links were used.

| Borough | Address points | Distinct BINs | Footprint + PLUTO | HPD link | Any violation | Any problem |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Manhattan | 20 | 17 | 20 | 12 | 10 | 7 |
| Bronx | 20 | 20 | 20 | 13 | 5 | 9 |
| Brooklyn | 20 | 17 | 20 | 19 | 15 | 18 |
| Queens | 20 | 18 | 20 | 7 | 6 | 5 |
| Staten Island | 20 | 16 | 20 | 3 | 1 | 2 |
| Total | 100 | 88 | 100 | 54 | 37 | 41 |

Except for distinct BINs, counts are address points. There were 49 distinct HPD building IDs. Each point matched one footprint and at most one HPD building. Blank event flags indicate no HPD match; `0` means the matched building had no row in that table at query time. Neither proves absence of a problem.

This small, clustered sample includes addresses outside rental housing. Do not extrapolate borough rankings, residential coverage, or address accuracy from it.

## Cases to preserve

- **Unresolved HPD identity:** [BIN 1086268](https://data.cityofnewyork.us/resource/kj4p-ruqc.json?bin=1086268&$select=buildingid,bin) had no exact HPD match despite footprint `516853` and lot `1000010010`. Check eligibility, identifier changes, and vintage before assigning a cause.
- **Different lot references:** [BIN 1002736](https://data.cityofnewyork.us/resource/5zhs-2jue.json?bin=1002736&$select=base_bbl,mappluto_bbl) has physical `base_bbl=1002120024` and `mappluto_bbl=1002127503`. [Only the latter matched PLUTO](https://data.cityofnewyork.us/resource/64uk-42ks.json?$select=bbl,address&$where=bbl%20in%20%281002127503,1002120024%29). Preserve both relationships.
- **Aliases:** Queens address points `11` and `12` both resolve to BIN `4000006`. Preserve hyphenated numbers. A building with multiple addresses should not multiply its events.

Next test free-text Geosupport resolution against manually verified rental listings, including multi-building lots, condos, new developments, and ambiguous entrances. Require a selection or disclose uncertainty when several buildings are plausible.
