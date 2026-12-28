# Emergency services and healthcare

Build the self-hosted map inventory after restoring the NYC address database:

```sh
NYC_LAYER_RUNTIME=/path/to/restore node scripts/build-service-locations.ts
```

The builder saves source responses under `.alchemy/service-locations/`. Set `SERVICE_SNAPSHOT` to the printed directory to replay those inputs with the same address release. Preserve `apps/api/dist/public/nyc/services.json` in the release. Its snapshot digest covers source hashes, the address release, mapped sites and exclusions. Run `SERVICE_LOCATIONS=1 SMOKE_URL=http://127.0.0.1:8794 pnpm exec playwright test service-locations` against a full local preview.

- [FDNY](https://data.cityofnewyork.us/d/hc8x-tcnd) supplies firehouse coordinates. A station can house multiple companies.
- [NYPD](https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page) supplies the precinct roster, addresses and phone numbers. Match a unique NYC address point or a reviewed alternate address in the [Facilities Database](https://data.cityofnewyork.us/d/ji82-xba5) with the same precinct number and borough. Omit unresolved intersections. A precinct house does not establish which precinct serves a given address.
- [NYS Health facilities](https://health.data.ny.gov/d/vn5v-hh5r) supplies fixed locations. Deduplicate by facility ID, prefer agency coordinates and fall back to a unique NYC address point. Clinics include diagnostic and treatment centers and extension clinics. Mobile and school-based facility classifications are excluded. A listed clinic may restrict access or offer specialty services only.
- [NYS Health certification](https://health.data.ny.gov/d/2g9y-7kqm) supplies the exact Emergency Department service, joined by facility ID. Hospitals & ERs includes standalone ERs and shows each facility once. Legacy `emergency` links select `hospitals`. No inference about entrances, availability, hours, capacity or response time.

These layers ignore the report date filter. Counts on the map group nearby points visually. Distances use straight-line meters from the selected address. No individual practitioner directory is included.
