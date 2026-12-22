# NYC place snapshots

Run from the repository root with Node 24 and `uv`. Use a new output path outside the repository. Allow a few GB for the statewide OSM download, geometry index and raw files.

```sh
NYC_PLACES_DIR=/tmp/opencode/places-new node scripts/download-places.ts
NYC_PLACES_INPUTS=/tmp/opencode/places-new-inputs NYC_PLACES_DIR=/tmp/opencode/places-replay node scripts/download-places.ts
diff -r /tmp/opencode/places-new /tmp/opencode/places-replay
```

Keep the sibling `-inputs` directory privately for replay. Its `inputs.json` records raw SHA-256 digests and retrieval times. Fresh runs check Socrata counts and a pinned Geofabrik file digest. For a refresh, update the dated PBF URL and digest together after checking Geofabrik's published checksum. Daily files can expire. Socrata data can change between requests; replay from saved inputs for exact comparison.

Import only directories with a complete `manifest.json`. Each layer is UTF-8 NDJSON sorted by source and source ID, with a final LF included in SHA-256. `retrievedAt` is the latest input retrieval time for that layer. Source vintage can be much older. Only public place labels, IDs, coordinates and selected descriptive attributes are exported. Render labels as plain text.

## Interpretation and reuse

Coordinates are WGS84 decimal degrees, retaining source numeric precision for mapped points (OSM generally seven decimal places). Extra digits in derived points convey no survey accuracy. A radius measures straight-line proximity to a point. It cannot establish walking time, accessibility, business hours or current conditions.

- **Transit:** Metropolitan Transportation Authority, [Subway Entrances and Exits: 2024](https://data.ny.gov/d/i9wp-a4ja), under [OPEN NY terms](https://data.ny.gov/download/77gx-ii52/application/pdf). Preserve credit and vintage; lawful reuse is generally permitted subject to dataset-specific terms. Includes Staten Island Railway. Keep `entry_allowed=YES` and the supplied entrance coordinates. IDs combine station, coordinates and entrance type. Several entrances can serve one station. Daytime routes and elevator labels are historical.
- **Recreation:** NYC Parks [Parks Properties](https://data.cityofnewyork.us/d/enfh-gkve) and [Athletic Facilities](https://data.cityofnewyork.us/d/qnem-b8re). Keep non-retired properties (including operational and undeveloped land) and active facilities. IDs use `gispropnum` and `system` respectively, with a geometry digest for missing facility keys. Facility labels include primary sport and additional flagged courts. These polygon sources lack entrance coordinates. Use a representative interior point on the largest polygon by coordinate area. Large or fragmented properties can be missed near their edges. Individual courts may share a park. Check permits and public access separately.
- **Amenities:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [Geofabrik New York](https://download.geofabrik.de/north-america/us/new-york/index.html), 2026-12-21. Keep attribution visible with a license link. Treat the derived amenities database as [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); preserve notices and meet share-alike and database availability obligations when publicly used or distributed. Keep it separable from other layers. Clip points to NYC Department of City Planning [Borough Boundaries](https://data.cityofnewyork.us/d/gthc-hcne), excluding water.
- **City sources:** Credit NYC Parks and NYC Department of City Planning via NYC Open Data. NYC Administrative Code §23-502 provides for broad reuse of public datasets. Retain provenance and transformation notes; review [NYC terms](https://www.nyc.gov/home/terms-of-use.page) and any source-specific restrictions before redistribution.

OSM IDs retain element type and number. Include nodes and assembled areas tagged `shop=supermarket|grocery|convenience|greengrocer`, `amenity=pharmacy` or `shop=pharmacy`, and `shop=laundry` unless `self_service=no`. Only explicit `self_service=yes` confirms a laundromat tag. Exclude `access=no|private` and `disused=yes`. For areas, prefer a shared outer-ring node marked `entrance=main`, then `yes` or `shop`, breaking ties by node ID. A shared building entrance may serve multiple businesses. Otherwise use the same interior-point rule as parks. Coverage depends on volunteer mapping; different objects can describe one business.
