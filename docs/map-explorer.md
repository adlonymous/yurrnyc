# Local map explorer

Open `http://127.0.0.1:8787/` after the development server finishes importing. The initial address is 2860 Grand Concourse, Bronx. Search by street address and borough, then select an entrance if prompted. Choose a date window ending November 30, 2026 and a 100, 250 or 500 meter radius. The radius applies to neighborhood evidence only.

Type a house number and street for suggestions. Use the arrow keys and Enter, or select a footprint at zoom 15 or higher. Yellow highlights the selected BIN. Several entrances can belong to one building. A building without a registered address point cannot be investigated from its footprint. Focusing the search field shows up to five recent address points from this browser.

**Copy link** uses a URL fragment containing the resolved address, point and release identifiers, dates, radius and layer visibility. Recipients need access to the same server and releases. Treat the address as private. **Save address** stores this view, checklist and notes in local browser storage. Compare two to four different buildings for the same period and radius in **Shortlist**. Reopen a saved view to inspect the evidence. Browser profile users can read these notes. Clearing site data removes them.

Select a building count or a problem type to read the matching records. **All records** opens the entire HPD history for the selected period. One complaint can have several problem rows. Violation dates reflect inspections, and open status reflects extraction time.

Select the colored letter to toggle a layer. A filled circle means visible; an outlined circle means hidden. Its chart shows monthly activity relative to that layer’s peak. Select its name to read all matching records, including those hidden on the map. Each marker groups exact coordinates, with its color taken from the most frequent visible topic and size based on volume. Click it to inspect the topics at that location. Nearby reports can describe the same incident.

Select a month in the records panel to filter the list. The map keeps its original date range. Sort by date or, for nearby evidence, distance. **Show on map** centers the selected record. Expand **Source notes & pinned investigation query** to inspect the underlying API selection.

**Places & street activity** loads one layer per expanded row, nearest points first, in pages of 250. Its filter searches loaded rows only. Distances refer to mapped points and can differ from walking distances. See [places](places-extraction.md), [street activity](street-activity-extraction.md), [property matching](properties.md), [winter comparisons](hpd-trends.md), [inspection results](inspection-results.md) and [release conditions](mvp-rights.md). Check current posted parking signs. A permit does not confirm ongoing work. Do not attribute nearby complaints to an individual building.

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
