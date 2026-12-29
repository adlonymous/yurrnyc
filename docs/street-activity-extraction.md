# NYC street activity extraction

Use Node 24 and two private directories outside the checkout. Keep the raw CSVs private: they include public agency record keys. Only import a completed output directory with `manifest.json`.

```sh
node scripts/street-activity-sources.ts /tmp/opencode/yurr-street-input
node scripts/download-street-activity.ts /tmp/opencode/yurr-street-input /tmp/opencode/yurr-p0-streets
```

The first step selects citywide columns via Socrata. The second requires a new output directory, checks source counts (except the grouped geometry lookup), validates dates and unique keys, and hashes the exact NDJSON bytes. Replay saved CSVs and their JSON sidecars for this snapshot. Live releases can change row order, identifiers and coverage. The NYPD year-to-date feed rolls over; update the historic/current split and coverage checks before refreshing after rollover or a new quarter.

## December 22, 2026 extract

Dates use NYC calendar days. Permit issue dates span December 1, 2025 through November 30, 2026. All points pass a bounding box of 40.47–40.93° N and 74.27–73.68° W. This coarse check can retain points outside the city boundary. Decimal precision does not establish accuracy.

- **Construction**: NYC Department of Buildings [DOB NOW](https://data.cityofnewyork.us/d/rbx6-tga4) (148,467) and [legacy permits](https://data.cityofnewyork.us/d/ipu4-2q9a) (7,054). Combine DOB NOW work types by permit, sequence and day; use legacy permit serials. Retain source building coordinates and snapshot status. Renewals and multiple permits may refer to one site. Omitted 659 issuances after grouping.
- **Roadwork**: NYC Department of Transportation [street permits](https://data.cityofnewyork.us/d/tqtj-sjs8). Of 709,246 authorizations, 130 have their own geometry. Another 690,872 use approximate locations from the same dataset across years. Match borough and street with unordered cross streets, or an unordered intersection pair. Use the first matching vertex average; reject conflicting matches over 100 m apart and geometries extending over 3,000 ft from the first vertex. Omitted 18,244 permits. A center may be off the street or far from work. The authorized period cannot establish actual construction or closure.
- **Parking**: NYC DOT [current signs](https://data.cityofnewyork.us/d/nfid-uabd). Of 441,874 rows, 351,962 have usable coordinates and recognizable regulation text, including 189,786 labeled `Street cleaning` from broom or sweeping descriptions. The text filter can miss unusual codes or include supporting panels. Preserve sign wording; check posted arrows, exceptions and suspension notices. Multiple signs can share a pole. No historical reconstruction, tickets, plates or meter inventory.
- **Incidents**: NYC Police Department [historic](https://data.cityofnewyork.us/d/qgea-i56i) December 2025 reports (43,834) and [current](https://data.cityofnewyork.us/d/5uac-w243) January–September 2026 reports (427,033). October and November are unavailable. Five invalid locations excluded. Report day can differ from occurrence day. Coordinates rounded upstream to 0.001° (roughly 111 m north/south and 84 m east/west); agency masking can move points farther. Only offense category and legal class accompany the day, coarse point and truncated SHA-256 complaint key. This key supports deduplication and can be linked to public data. No demographics, victim details or exact times. Complaints cannot establish guilt or neighborhood risk.

DOT coordinates use New York Long Island State Plane US survey feet (EPSG:2263), converted to six decimals with NAD83 treated as WGS84; datum differences can be meter-scale.

## Attribution and terms

Credit the named agencies via NYC Open Data and retain the manifest links. See [NYC Open Data terms of use](https://opendata.cityofnewyork.us/overview/#termsofuse) and [NYC.gov terms](https://www.nyc.gov/home/terms-of-use.page). The dataset metadata supplied no separate license identifier. Check current terms and agency restrictions before redistribution. Data is supplied as available, with no assurance of accuracy or agency endorsement.
