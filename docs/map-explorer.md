# Local map explorer

Open `http://127.0.0.1:8787/` after the development server finishes importing. The initial address is 2860 Grand Concourse, Bronx. Search by street address and borough, then select an entrance if prompted. Choose a date window ending November 30, 2026 and a 100, 250 or 500 meter radius. The radius applies to neighborhood evidence only.

Check a layer to display it. Select its name to read all matching records, including those hidden on the map. Each marker groups exact coordinates, with its color taken from the first visible record and size based on volume. Click it to inspect the topics at that location. Nearby reports can describe the same incident. HPD status reflects extraction time. Use **View HPD records** for building evidence and warnings. Each record list exposes its pinned API query.

## Prepare the data

Run `pnpm build:basemap` before starting the server. This networked step fetches NYC Open Data [borough boundaries](https://data.cityofnewyork.us/d/gthc-hcne), [parks](https://data.cityofnewyork.us/d/enfh-gkve), [centerlines](https://data.cityofnewyork.us/d/inkn-q76z) and [footprints](https://data.cityofnewyork.us/d/5zhs-2jue). Use `pnpm build:basemap --streets-only` to skip downloading footprints. Compressed geometry goes under `apps/api/dist/public/nyc/`. Rebuild after cleaning that directory. Leaflet, icons, fonts and geometry load from the Worker origin. Geometry supplies visual context only; its generation date can differ from the evidence.

Set `NYC_ADDRESS_DIR` using the [address instructions](address-investigations.md), plus one or more of [NYC_HPD_DIR](hpd-history.md), [NYC_311_DIR](service-requests.md) and [NYC_CITY_DIR](inspection-releases.md). Start `pnpm dev` and wait for “YurrNYC listening”. Each startup imports selected extracts into ephemeral local storage. Without the files, the explorer shows unavailable sources. The map build and citywide extracts are outside Git and offline CI.

The browser follows all evidence pages before showing results. Dense locations can take longer, especially at 500 meters. Changing dates or radius keeps the selected address and release IDs; a new address submission requests current releases. The browser cancels superseded queries. Hosted delivery and load testing of this interface remain pending.
