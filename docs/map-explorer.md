# Local map explorer

`/` opens Welcome on every visit. Search for an address or choose **Explore the map** to enter `/map`. Bookmark `/map` to go straight to the explorer. The YurrNYC logo returns to Welcome. Older links with a saved map or investigation fragment still open directly.

This page describes the current renderer. The [map layer specification](map-layer-policy.md) defines which datasets should retain density shading and which require building, street, site or destination geometry.

Open `http://127.0.0.1:8787/` after import, `pnpm build:streeteasy` and `pnpm build:zillow`. The homepage shows StreetEasy neighborhood asking rents with no selected address. **Layers → Clear all** saves a blank map in the URL. The logo restores all-size rent shading. **Copy map link** shares the visible area, layers, apartment size and dates, including your map center if you used location. Map overlays use the current release.

## StreetEasy market timeline

On December 25, 2026, the project owner confirmed that StreetEasy permission covers visualization in YurrNYC, redistribution of raw data, and programmatic access through YurrNYC’s API and MCP. Keep StreetEasy attribution across these uses.

Run `pnpm build:streeteasy` after building the basemap. The [builder](../scripts/build-streeteasy.ts) checks the November 2026 [master report](https://cdn-charts.streeteasy.com/Master%20Report.zip), [dashboard boundaries](https://cdn-charts.streeteasy.com/chart/v2/data/neighbs.json) and local land mask against pinned hashes. For offline replay set `STREETEASY_INPUTS` to the directory containing `streeteasy.zip` and `se-areas.json`. Set `STREETEASY=1` for browser checks.

The map joins on borough and StreetEasy neighborhood. Published medians cover 163 neighborhoods overall, 115 studios, 144 one-bedroom, 144 two-bedroom and 139 three-or-more-bedroom areas. Unpublished cells stay blank. The colors use a fixed $1,500–$7,500 scale across sizes, with extremes clamped. On a roughly 19 m grid, 48 smoothing passes each transfer one fifth of the difference with each connected cardinal neighbor. Water, missing observations and areas without shared topology block transfer. The transition is strongest within about 160 m of a border. Taps use the unblended neighborhood ID at grid resolution and return the original monthly median. StreetEasy's neighborhood can differ from the official statistical area in address details. The report date filter does not change this snapshot.

Choose a measure under **Layers → Housing market**. The month picker, slider and Play button control StreetEasy from January 2010 through November 2026. Playback from the latest month starts at the earliest available month. A shared link preserves the measure, month and bedroom or property type. Zillow, HPD and public records keep their own dates.

Only asking rent uses blended borders. Other measures use one value per neighborhood and fixed scales across months. Annual changes start in January 2011 and compare the same month one year earlier. Missing endpoints and zero denominators stay blank. Orange and teal indicate values below and above zero for annual changes, or below and above 100% for sale-to-list ratios. Taps show the unclamped values.

The [history importer](../scripts/streeteasy-history.ts) writes 45 compressed reports and `nyc/streeteasy/history/manifest.json` with source, coverage and validation counts. The 43 neighborhood reports include city and borough rows. Separate price and rental indices begin in 2005 and 2007 respectively and have only city and borough data. New Hyde Park has no matching StreetEasy polygon. The archive preserves its rows and 15 negative days-on-market observations; the map excludes both.

## City layers

After `build:map-layers`, run `pnpm build:mobility` (Python 3.11+ and requests). Retain `.alchemy/mobility` with the release for offline replay. The builder reuses these files until explicitly replaced. Review schedule dates before refreshing. `nyc/mobility/index.json` records source URLs, checksums, retrieval times and derived layer counts. Historical schedules and station locations are snapshots. The only continuously refreshed data is station status.

- [DOT bike routes](https://data.cityofnewyork.us/d/mzxg-pwib), [bus lanes](https://data.cityofnewyork.us/d/ycrg-ses3) and [ParkNYC block faces](https://data.cityofnewyork.us/d/e7yp-wx55) use published lines. A bike segment may be protected in only one direction. Check local signs for bus and parking restrictions.
- [Citi Bike](https://citibikenyc.com/system-data) uses GBFS NYC District station IDs. While selected, the browser requests `/v1/map/citi-bike` every minute. The Worker streams station status from a fixed URL without forwarding the user's address or cookies. Reports over five minutes old and disabled returns have unknown dock counts. Shared links show the latest available status.
- [MTA GTFS](https://www.mta.info/developers) subway and six bus feeds supply the next six scheduled departures within 24 hours, in New York time. Include after-midnight service and calendar exceptions; exclude final arrivals and no-pickup stops. Join [MTA stations](https://data.ny.gov/d/39hk-dx4f) to GTFS platform parents and entrances by station ID. Bus times use exact stop IDs. Refresh the cached GTFS inputs before bus coverage ends Jan 2, 2027 and subway coverage ends May 15, 2027.
- NYPD offense filters use exact agency categories from the existing incident snapshot. The same filter applies to the density grid and its evidence. Blended dated reports end in September 2026 when paired with NYPD. Incidents are coarse and cannot identify a building.
- Recreation uses NYC Parks inventory points with primary and additional court tags. Construction, street reports and DOT authorizations appear at their source or approximate coordinates from zoom 15. Group identical positions and preserve source IDs.
- Run `pnpm build:rodent-lots` after `build:map-layers` (Python 3.11+ and requests). Preserve `.alchemy/rodent-lots` for offline replay. The builder checks December 2025 through November 2026 DOHMH `p937-wjvj` IDs, dates, results and coordinates against the frozen layer. Both sources must agree on a complete borough/block/lot identifier and NYC Finance `i38t-6if2` must supply one polygon record. Reject points more than 100 m outside its bounding box on either axis. `nyc/rodent-lots/index.json` records hashes and exclusions. At zoom 15+, each lot shows the latest matching visit in the selected period. Nearby mode filters by investigation IDs; address counts and distances still use reported coordinates and include unmatched visits. Boundaries represent the downloaded tax map, not historical ownership.

**Transit** includes Subway, Bus, Bike and Parking. Subway combines routes, blue [MTA](https://www.mta.info/) station logos and teal entrance dots (2024) at zoom 15+. Overlapping stations share a marker until zooming in separates them. Bus combines thin orange routes, thick violet dedicated bus lanes and boarding points from the [MTA bus stops schedule](https://data.ny.gov/d/2ucp-7wg5) for Nov 16, 2026 through Jan 2, 2027, including shuttles. Bike combines green protected lanes, blue painted lanes and Citi Bike stations. Tap transit points for schedules and route highlights. These snapshots cannot confirm live service.

At zoom 15 and closer, **Parking** combines blue DOT sign marks and purple ParkNYC metered curbs. Legacy `meterZones` links open the combined `parking` overlay. Each 12 m sign symbol is centered at a sign and oriented using nearby road geometry within 32 m, favoring matching street names. The endpoints have no regulatory meaning. Tap for sign text and IDs. Of 351,962 signs, 1,215 lack nearby geometry and remain available in the address records list. **Illegal parking** is a separate 311 layer under Neighborhood conditions.

The thinner orange lines use [MTA bus shapes](https://data.ny.gov/d/bzwk-3hb4) from the same schedule as the stops. They include school, limited and shuttle variants. The service-colored lines use the December 2025 [subway and Staten Island Railway geometry](https://data.ny.gov/d/s692-irgq). Tap a line to see services at that point. A route passing a stop does not guarantee boarding or current service.

Tap a stop or entrance to highlight its listed services, including when the route layers are off. Closing the popup restores the selected layers. Bus highlights show all published variants of the route name. Subway highlights use the entrance inventory's daytime services, with S mapped by station to the 42 Street, Franklin Avenue or Rockaway Park shuttle. The highlights do not specify a trip, direction or live schedule.

Run `pnpm build:transport` after `build:map-layers` and the street basemap. For offline replay, set `MTA_BUS_CSV` to the pinned CSV and `MTA_ROUTE_INPUTS` to the folder containing `bzwk-3hb4.json` and `s692-irgq.json`. The builder records the query URLs, checksums and source snapshots in `nyc/transport/index.json`.

The last two heatmap selections form a continuous blend. Purple increases to the right on the legend, green increases upward, and navy indicates high ranks on both axes. Each layer keeps its own 1–100 rank. Areas without both ranks stay unshaded. Click to see individual ranks and contributing records. With additional selections, change either axis in the legend. The link preserves the pair and its order.

Each heatmap ranks its own record density. The overview sums counts for the selected months in 1/400° grid cells. Counts contribute from cell centers up to approximately 500 m away with weight `(1 − (distance / 500 m)²)⁴`. Distances use Web Mercator at 40.7° latitude. The 1–100 scale compares positive density samples on NYC land, independent of the viewport and zoom. Blank areas have no contributing data. A rank describes record concentration; it does not measure risk, service quality, or rates per person or housing unit. The evidence list includes every record in the contributing cells, before weighting.

**HPD complaints and violations** shade individual footprints independently of the heatmap. Choose **Zoom to buildings** at wide zooms. When both measures are selected, the building legend switches the fill. Select a footprint for both counts and choose an address to investigate its original records. The 1–100 rank is the rounded-up middle percentile among matched NYC buildings with at least one filing of that kind in the selected window. Each BIN counts once. Counts are unadjusted for unit count. White means a unique link with no matching filings; gray means no usable link.

Build these overlays with `pnpm build:hpd-footprints` after exporting the [HPD history](hpd-history.md) v4 archive with `scripts/export-hpd-assets.ts` and building matching Leaflet and vector geometry. The builder reads the 2,048 local shards and writes four compressed date windows and a manifest under `apps/api/dist/public/nyc/hpd-footprints/`. Regenerate whenever either source changes. A blank event BIN can inherit the unique HPD building link. Nonempty conflicting BINs are excluded during import. The browser never requests the private history shards or falls back to legacy housing density tiles. Set `HPD_FOOTPRINTS=1` alongside `VECTOR_MAP=1` and `CITY_LAYERS=1` for real-data browser regressions.

Search by street address and borough (try 2860 Grand Concourse, Bronx), then select an entrance if prompted. Close the investigation to return to the previous map area. The YurrNYC logo resets the view, dates and layers. Choose a date window ending November 30, 2026 and a 100, 250 or 500 meter radius. The radius applies only to nearby investigation records. Inventory layers ignore dates.

To generate citywide overlays, stop the fully imported local runtime and run `NYC_LAYER_RUNTIME=/path/to/runtime pnpm build:map-layers` from the repository root. The runtime must contain `d1/` with a single release per dataset. This builds December 2025 through November 2026 tiles under `apps/api/dist/public/nyc/layers`. Regenerate alongside the matching releases before packaging. Set `CITY_LAYERS=1` for browser tests against that build.

Type a house number and street for suggestions. Use the arrow keys and Enter, or select a footprint at zoom 15 or higher. Yellow highlights the selected BIN. Several entrances can belong to one building. A building without a registered address point cannot be investigated from its footprint. Focusing the search field shows up to five recent address points from this browser.

**Copy link** uses a URL fragment containing the resolved address, point and release identifiers, dates, radius and layer visibility. Recipients need access to the same server and releases. Treat the address as private. **Save address** stores this view, checklist and notes in local browser storage. Compare two to four different buildings for the same period and radius in **Shortlist**. Reopen a saved view to inspect the evidence. Browser profile users can read these notes. Clearing site data removes them.

Select a building count or a problem type to read the matching records. **All records** opens the entire HPD history for the selected period. One complaint can have several problem rows. Violation dates reflect inspections, and open status reflects extraction time.

Select the colored letter to toggle a layer. A filled circle means visible; an outlined circle means hidden. Its chart shows monthly activity relative to that layer’s peak. Select its name to read all matching records, including those hidden on the map. Each marker groups exact coordinates, with its color taken from the most frequent visible topic and size based on volume. Click it to inspect the topics at that location. Nearby reports can describe the same incident.

Select a month in the records panel to filter the list. The map keeps its original date range. Sort by date or, for nearby evidence, distance. **Show on map** centers the selected record. Expand **Source notes & pinned investigation query** to inspect the underlying API selection.

**Places & street activity** loads one layer per expanded row, nearest points first, in pages of 250. Its filter searches loaded rows only. Distances refer to mapped points and can differ from walking distances. See [places](places-extraction.md), [street activity](street-activity-extraction.md), [property matching](properties.md), [winter comparisons](hpd-trends.md), [inspection results](inspection-results.md) and [release conditions](mvp-rights.md). Check current posted parking signs. A permit does not confirm ongoing work. Do not attribute nearby complaints to an individual building.

## Real-time vector preview

The 3D build writes `ground.bin` (49 coarse survey tiles) and `landmarks.bin` (385 overview models). Each contains a little-endian 32-bit JSON index length, a UTF-8 table of relative paths to `[offset, length]` pairs, and the original file bytes. The browser reuses both downloads in memory across zooms. The map prepares them on zoom-out or while 3D is idle; idle preloading skips connections reporting data saver or 2G. The SDK falls back to individual files if a pack fails. The esbuild import in `apps/api/build.mjs` confines this fetch handler to the Tiltshift SDK. Verify the request-count test in `tests/e2e/nyc-3d.spec.ts` when updating the SDK.

Run `pnpm build:nyc-3d` (Python 3 with `requests`) and `pnpm build` before starting the preview. Open `/?map=vector&mode=3d#view=40.74106,-73.98963,17&overlays=transit,subwayRoutes`. Switch between **2D** and **3D** beside zoom. From Leaflet, selecting 3D opens the vector renderer at the current location. The vector map retains 3D across zoom levels, boroughs and searches. Existing `flatbush=3d` links still work. Set `NYC_3D=1` with `VECTOR_MAP=1`, `CITYWIDE=1` and `TRANSPORT=1` to test the preview.

The browser loads the [Tiltshift SDK](https://tiltshiftmaps.com/home/sdk/) and illustrated tiles from our own origin on demand. `scripts/build-nyc-3d.py` verifies SDK 0.1.1 release `2d78e076b2b0a7fe`, retains the full New York pack with landmark models and source notices, and groups survey tiles into 2×2 blocks. The Worker returns the original tile bytes at `/v1/map/3d/{level}/{x}_{y}.bkt` using the ASSETS binding. Keep the MIT license, dataset notices and [map credits](https://tiltshiftmaps.com/home/license/) with the build. The buildings are generalized and may predate redevelopment. Address pins and route overlays remain available. Area shading is lighter and HPD footprint colors resume in 2D.

### 3D building identification

Run `pnpm build:3d-bins` after the NYC 3D, basemap and vector builds. `scripts/tiltshift_sources.py` checks the [pinned source index](https://github.com/tiltshift-maps/tiltshift/tree/f5aa2f68cbeb4636b71f71eecb33280d8ca10c56/sources/new-york), register, detailed tile hashes, archive hashes, ordinals and command counts. Run `python3 scripts/tiltshift_sources.py` to replay extraction even when the verified intermediate inventory exists. The join requires a unique NYC footprint ID and BIN pair with a consistent anchor inside the footprint bounding box. Landmark models require an explicit single BIN citation and a compatible footprint. The manifest records counts and release identifiers. District rows are `[x16, y16, seed, BIN, DOITT, tileX, tileY, ordinal]`; the last three fields locate `3/{tileX}_{tileY}/{ordinal}/source.json` in the source archive for `floor(tileX/4)_floor(tileY/4)`.

The browser asks Tiltshift which model is visible at the clicked pixel. It matches that model by landmark ID or exact 1/16 m survey anchor and seed. Coarser representations may need a closer zoom. Missing or ambiguous links never fall back to the 2D building beneath a roof. The user chooses among addresses for the BIN. A valid BIN does not guarantee address or HPD coverage.

Append `?map=vector` before the investigation fragment to try MapLibre GL JS. Use `?map=leaflet` or omit the parameter for the existing map. Keep the same host and port when comparing saved addresses: local storage is scoped to the origin. If the vector archive or WebGL cannot initialize, the explorer falls back to Leaflet. Check the MapLibre credit to confirm which renderer is active.

After the full `pnpm build:basemap`, install `uv` and Tippecanoe (tested with 2.79.0; set `TIPPECANOE` for a custom executable). Build and serve the same release:

```sh
export NYC_VECTOR_DIR="$PWD/.alchemy/vector-map"
pnpm build:vector-map
# Keep the dataset variables from Prepare the data below.
pnpm dev
```

The builder deduplicates the existing NYC blocks by feature ID and produces PMTiles v3 at zooms 12–15. Buildings begin at 14 and retain BIN and footprint ID. MapLibre renders fractional camera positions and overzooms the highest resolution tiles. Street labels use local fonts. The Worker reads bounded byte ranges from immutable 32 MiB R2 parts; the browser gets the archive digest from `/nyc/vector.json`. Rebuild both outputs together. The basemap remains separate from investigation evidence.

The same build uses Pillow through `uv` to draw `/nyc/overview.png` from the land, street and park blocks. MapLibre keeps this image under the vector tiles so newly exposed areas show a coarse street map during rapid zoom-outs. The image covers NYC only. Rebuild older vector releases to include it.

For a disposable copy of an already imported Miniflare runtime, run `pnpm build` then `VECTOR_PREVIEW_RUNTIME=/absolute/path/to/copy node scripts/vector-preview.mjs`. This writes vector parts to the copy and listens on loopback port 8793. Never point it at a running server or an approved candidate.

### Replay gestures

Run each renderer separately to avoid competing for the GPU. Use the same seed and dimensions for both. `VULKAN=1` requests accelerated Chromium on Linux and rejects a software renderer. Omit it for the browser default. Set `CHROMIUM_PATH` for a system browser.

```sh
VULKAN=1 SEED=721 WIDTH=1440 SMOKE_URL='http://127.0.0.1:8793/?map=leaflet' pnpm benchmark:gestures
VULKAN=1 SEED=721 WIDTH=1440 SMOKE_URL='http://127.0.0.1:8793/?map=vector' pnpm benchmark:gestures
CITYWIDE=1 VECTOR_MAP=1 SMOKE_URL=http://127.0.0.1:8793 pnpm exec playwright test
```

The benchmark reports animation frame intervals, long tasks and exposed canvas edges during 24 mixed gestures. It cannot measure physical display latency or identify missing content inside an intact canvas. Test on actual phones before general rollout.

## Ask YurrNYC

Select **Ask YurrNYC** after an address loads. Try “Any open violations?”, “When was the latest noise report?” and then “What about November within 100 m?” The last question keeps the noise topic and changes the map. **View evidence** restores the address selection, date, radius, layer visibility and release IDs from that answer. The explorer checks the investigation ID before opening the matching source rows.

The browser recognizes one topic per question: HPD complaints, violations, heat, hot water, mold, pests, noise, illegal parking, sanitation, street conditions or rodent inspections. Ask for the latest date or a count. The date presets are November, the last 3 or 6 months of coverage, and the full year ending November 30, 2026. Choose 100, 250 or 500 meters for nearby searches. Layer visibility affects markers only. A complaint may cite multiple problem records.

This first agent uses local rules. It can miss wording or summarize a broader category than requested. Check the topic and date shown in each answer. It cannot assess safety, current living conditions or whether repairs were made. Questions stay in browser memory; filter changes and citations send structured investigation queries to the Worker. Up to 20 turns remain until you clear chat, submit an address or reload.

## Prepare the data

Run `pnpm build:basemap` before starting the server. This networked step fetches NYC Open Data [borough boundaries](https://data.cityofnewyork.us/d/gthc-hcne), [parks](https://data.cityofnewyork.us/d/enfh-gkve), [centerlines](https://data.cityofnewyork.us/d/inkn-q76z) and [footprints](https://data.cityofnewyork.us/d/5zhs-2jue). Use `pnpm build:basemap --streets-only` to skip downloading footprints. Compressed geometry goes under `apps/api/dist/public/nyc/`. Rebuild after cleaning that directory. Leaflet, icons, fonts and geometry load from the Worker origin. Geometry supplies visual context only; its generation date can differ from the evidence.

Set `NYC_ADDRESS_DIR` using the [address instructions](address-investigations.md), plus one or more of [NYC_HPD_DIR](hpd-history.md), [NYC_311_DIR](service-requests.md) and [NYC_CITY_DIR](inspection-releases.md). Start `pnpm dev` and wait for “YurrNYC listening”. Each startup imports selected extracts into ephemeral local storage. Without the files, the explorer shows unavailable sources. The map build and citywide extracts are outside Git and offline CI.

For all layers, use `pnpm refresh:sources /absolute/new/private/directory` with Node 24 and `uv` installed. This is a multi-GB download. Start the app using the resulting directory as `root`:

```sh
NYC_ADDRESS_DIR="$root/addresses" NYC_CITY_DIR="$root/inspections" \
NYC_HPD_DIR="$root/hpd" NYC_311_DIR="$root/311" NYC_PROPERTY_DIR="$root/properties" \
NYC_PLACES_DIR="$root/places" NYC_STREETS_DIR="$root/streets" \
NODE_OPTIONS=--max-old-space-size=12000 pnpm dev
```

Wait for the listening message after all imports. Miniflare binds its port before ingest completes. Run `CITYWIDE=1 SMOKE_URL=http://127.0.0.1:8787 pnpm exec playwright test` for the full renter workflow. The browser follows all HPD, 311 and inspection pages before showing counts. Dense locations can take longer, especially at 500 meters. Changing dates or radius keeps the selected address and release IDs; a new address submission requests current releases. The browser cancels superseded queries. Hosted delivery and load testing remain pending.

## Zillow Research housing market

Run `pnpm build:zillow` from the repository root before previewing. To replay the December 25, 2026 download, set `ZILLOW_INPUTS` to a directory containing `zillow-rent-full.csv`, `zillow-home-full.csv` and `zillow-zcta.geojson`. The [builder](../scripts/build-zillow-market.ts) checks all three SHA-256 pins and writes two compressed assets under `apps/api/dist/public/nyc`. Archive inputs locally: Zillow revises the original URLs. Review usage rights before public redistribution. Test with `ZILLOW_MARKET=1` alongside citywide data, city layers and both renderers.

**Layers → Housing market → Zillow · ZIP** shows November 2026 [Zillow Research](https://www.zillow.com/research/data/) smoothed all-home ZORI (typical monthly market asking rent) or seasonally adjusted smoothed mid-tier ZHVI (typical home value), plus annual changes from November 2025. The report date filter is independent. These ZIP estimates cannot establish apartment prices, signed leases, sale prices or dollars per square foot.

ZIP shading temporarily replaces heatmaps; HPD footprints remain independent. Each published NYC ZIP has equal weight in its measure's 1–100 midpoint rank. Rent covers 152 ZIPs, home values 177, annual changes 128 and 174 respectively. Blank areas have no mapped observation. Census 2020 ZIP Code Tabulation Areas approximate postal ZIPs; 10118 has no matching polygon. Address details use the resolved postal ZIP directly. Shared links select a measure against the installed market release.
