# Free-text address resolution and missing HPD links

Checked December 21, 2026. The [first study](geography.md) started from known address point IDs. Here we sent text to [GeoSearch](https://geosearch.planninglabs.nyc/docs) and compared the resulting building IDs with the stored references. This tests agreement between public sources. Real listing accuracy still needs an independent sample.

## When one letter changes the building

The [baseline](../../catalog/research/nyc-geosearch.csv) used `house_number full_street_name, borough` from AddressPoint, without suffixes or range ends. Send each `query` as `text` with `size=5` to `/v2/search`. Compare `features[].properties.addendum.pad.bin` with `expected_bin`. Ranks start at one; blank means absent from the five results.

- Of 100 points (95 distinct input strings), 99 returned the reference BIN first. GeoSearch labeled 98 top results `fallback` and two `exact`.
- The mismatch was address point `5021911`. The baseline omitted `house_number_suffix=B`. [4 Garden St](https://geosearch.planninglabs.nyc/v2/search?text=4%20Garden%20St%2C%20Staten%20Island&size=5) returned BIN `5110999`, the building associated with **4A**. [4B Garden St](https://geosearch.planninglabs.nyc/v2/search?text=4B%20Garden%20St%2C%20Staten%20Island&size=5) returned BIN `5110998`, on a different lot. [AddressPoint records](https://data.cityofnewyork.us/resource/uf93-f8nk.json?$select=bin,house_number,house_number_suffix&$where=bin%20in%20%285110998,5110999%29) also include an unsuffixed 4.
- [Retesting all nine suffixes](../../catalog/research/nyc-geosearch-suffixes.csv), including a fractional number, put the reference BIN first in all nine. Preserve both runs to catch a regression in address formatting.

Additional probes: `21 John Street` produced candidates in Manhattan, Staten Island, and Brooklyn. `9999999 Imaginary Place Brooklyn` returned `75 TECH PLACE`. A nonempty result alone cannot establish identity. A Queens test with `5-35 54th Avenue, Long Island City, NY 11101` returned the expected BIN `4000006`.

**Resolver requirements:** Preserve house-number suffixes, fractions, and Queens hyphens separately from apartment labels. Validate number, street, borough, and any supplied ZIP against candidates and known aliases. Reject unrelated fallbacks. Ask for clarification on conflicting buildings or missing borough context. Save the selected BIN, lot relationship, source version, and coordinates with the investigation. Do not rerun a live geocoder during snapshot replay.

GeoSearch uses PAD records. The distinct [Geoservice API](https://geoservice.planning.nyc.gov/FAQ) requires a key; the [Function 1B](https://geoservice.planning.nyc.gov/Function1B) integration remains untested.

## Independent residential source: NYCHA

The [NYCHA residential address table](https://data.cityofnewyork.us/d/3ub5-4ph8) provided the reference BIN, BBL and query text independently of our AddressPoint sample. Its 2,955 rows represented 1,891 distinct BINs and 526 lots. Some source systems may share underlying city identifiers.

For each borough, keep addresses that occur once in that borough (2,904 eligible rows citywide). Sort by the original `address` string and select the zero-based index `floor((2i + 1) × eligible borough rows / 20)` for `i = 0…9`. Send `address, borough, NY zip_code` to GeoSearch with `size=5`. Count distinct NYCHA BINs per BBL using the full table.

All [50 first results](../../catalog/research/nyc-residential-geosearch.csv) matched both IDs, including 46 addresses on lots with multiple NYCHA BINs. The sample covers 50 buildings on 43 lots. A BBL-only comparison could miss wrong-building errors on shared parcels. Keep both assertions. These official addresses include borough and ZIP and exclude duplicate address strings. Private rental ads, incomplete inputs, and new developments still need separate validation.

## What happened to the 46 missing HPD links?

The [audit](../../catalog/research/nyc-hpd-unmatched.csv) covers 39 distinct BINs. PLUTO `unitsres` and `numbldgs` describe the entire lot. `hpd_on_lot` counts HPD building rows matching the BBL parsed as borough, five-digit block, and four-digit lot, including inactive rows. The last two columns count distinct HPD building IDs found directly by BIN in violations and problems.

| Residential units on lot | Address points | Interpretation |
| --- | ---: | --- |
| 0 | 20 | Six have a lot-level HPD match with a different BIN. |
| 1–2 | 23 | A residential address alone does not establish HPD inclusion. |
| 462 | 3 | Three aliases of BIN `1091905`, lot `1000530012`. Cause unresolved. |

No direct BIN lookup recovered an HPD event link for these 46 points. The [HPD register](https://data.cityofnewyork.us/api/views/kj4p-ruqc) covers specified registration, complaint, litigation, repair, and program criteria. It is not a census of every building.

For example, five points on lot `1000010010` share a lot with [an inactive HPD record for BIN 1086362](https://data.cityofnewyork.us/resource/kj4p-ruqc.json?boroid=1&block=1&lot=10&$select=buildingid,bin,recordstatus). Attaching those records by lot would misstate the building match. Return **“HPD building link unresolved”** and keep any lot evidence separate. Investigate address history and release lag for the 462-unit lot before inferring a cause.
