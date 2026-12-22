# Local map explorer

Open `http://127.0.0.1:8787/` after the development server finishes importing. The initial address is 2860 Grand Concourse, Bronx. Search by street address and borough, then select an entrance if prompted. Choose a date window ending November 30, 2026 and a 100, 250 or 500 meter radius. The radius applies to neighborhood evidence only.

Select a building count or a problem type to read the matching records. **All records** opens the entire HPD history for the selected period. One complaint can have several problem rows. Violation dates reflect inspections, and open status reflects extraction time.

Select the colored letter to toggle a layer. A filled circle means visible; an outlined circle means hidden. Its chart shows monthly activity relative to that layer’s peak. Select its name to read all matching records, including those hidden on the map. Each marker groups exact coordinates, with its color taken from the most frequent visible topic and size based on volume. Click it to inspect the topics at that location. Nearby reports can describe the same incident.

Select a month in the records panel to filter the list. The map keeps its original date range. Sort by date or, for nearby evidence, distance. **Show on map** centers the selected record. Expand **Source notes & pinned investigation query** to inspect the underlying API selection.

## Ask YurrNYC

Select **Ask YurrNYC** after an address loads. Try “Any open violations?”, “When was the latest noise report?” and then “What about November within 100 m?” The last question keeps the noise topic and changes the map. **View evidence** restores the address selection, date, radius, layer visibility and release IDs from that answer. The explorer checks the investigation ID before opening the matching source rows.

The browser recognizes one topic per question: HPD complaints, violations, heat, hot water, mold, pests, noise, illegal parking, sanitation, street conditions or rodent inspections. Ask for the latest date or a count. The date presets are November, the last 3 or 6 months of coverage, and the full year ending November 30, 2026. Choose 100, 250 or 500 meters for nearby searches. Layer visibility affects markers only. A complaint may cite multiple problem records.

This first agent uses local rules. It can miss wording or summarize a broader category than requested. Check the topic and date shown in each answer. It cannot assess safety, current living conditions or whether repairs were made. Questions stay in browser memory; filter changes and citations send structured investigation queries to the Worker. Up to 20 turns remain until you clear chat, submit an address or reload.

## Prepare the data

Run `pnpm build:basemap` before starting the server. This networked step fetches NYC Open Data [borough boundaries](https://data.cityofnewyork.us/d/gthc-hcne), [parks](https://data.cityofnewyork.us/d/enfh-gkve), [centerlines](https://data.cityofnewyork.us/d/inkn-q76z) and [footprints](https://data.cityofnewyork.us/d/5zhs-2jue). Use `pnpm build:basemap --streets-only` to skip downloading footprints. Compressed geometry goes under `apps/api/dist/public/nyc/`. Rebuild after cleaning that directory. Leaflet, icons, fonts and geometry load from the Worker origin. Geometry supplies visual context only; its generation date can differ from the evidence.

Set `NYC_ADDRESS_DIR` using the [address instructions](address-investigations.md), plus one or more of [NYC_HPD_DIR](hpd-history.md), [NYC_311_DIR](service-requests.md) and [NYC_CITY_DIR](inspection-releases.md). Start `pnpm dev` and wait for “YurrNYC listening”. Each startup imports selected extracts into ephemeral local storage. Without the files, the explorer shows unavailable sources. The map build and citywide extracts are outside Git and offline CI.

The browser follows all evidence pages before showing results. Dense locations can take longer, especially at 500 meters. Changing dates or radius keeps the selected address and release IDs; a new address submission requests current releases. The browser cancels superseded queries. Hosted delivery and load testing of this interface remain pending.
