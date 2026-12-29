# NYC building facts

Download into a **new** directory with `node scripts/download-properties.ts /tmp/opencode/yurr-p0-properties`. Set `NYC_PROPERTY_DIR` to that directory alongside `NYC_ADDRESS_DIR` for the local Worker. The downloader checks row counts and compares NYC Open Data update timestamps before and after extraction. Discard incomplete runs without a manifest.

```http
POST /v1/properties
Content-Type: application/json

{"origin":{"address":"2860 Grand Concourse, Bronx"}}
```

Replay the returned `query` verbatim. It pins `origin.addressVersion`, `origin.addressPointId` and the separate property `snapshotId`. Omitting either release selects the latest publication for that source. Unknown pins return 404; a missing latest release returns 503. Address conflicts follow [address resolution](address-investigations.md). A resolved address can have a null `lot` or `registration` with an explanation in `lotIssue` or `registrationIssue`. A missing match says nothing about compliance.

## Evidence and limits

- [NYC Planning PLUTO](https://data.cityofnewyork.us/d/64uk-42ks): the unique MapPLUTO BBL on the selected BIN’s footprints selects a tax lot. The physical BBL can differ for condos. Never use the physical lot as a PLUTO fallback. Building class, counts and ownership describe the lot. Year built can be approximate even to the decade. Age uses the year of the dataset update, so replay is stable. Blank or zero years are unknown; zero units are preserved. Blank ownership codes do not establish private ownership.
- [HPD Multiple Dwelling Registrations](https://data.cityofnewyork.us/d/tesw-yqqr): require one registration for the exact BIN, an unshared registration ID and a borough/block/lot matching a unique physical or MapPLUTO reference. An expired filing remains historical evidence. Dates describe the filing, independent of the explorer’s complaint window.
- [HPD Registration Contacts](https://data.cityofnewyork.us/d/feu5-w2e2): use only the corporation field for `Agent` and `CorporateOwner`, joined by registration ID. The downloader never selects individual contact fields. PLUTO owner labels are suffix-filtered in Socrata. Both projections apply the same conservative legal-suffix and character checks before writing files and again at import. Some real organizations are omitted; incorporated names can themselves contain personal names. Neither filing establishes current control or beneficial ownership.

The importer verifies checksums, field shapes, versions and counts, archives filtered JSONL and its manifest under `properties/<snapshotId>/` in R2, then publishes the D1 release only after both index counts agree. `snapshot.files` distinguishes agency `updatedAt` from `retrievedAt` and source counts from retained rows. Requests read D1 only. Run `pnpm exec vitest run tests/properties.test.ts` against the local Worker build.

## Local verification, 2026-12-22

PLUTO 26v3 (updated November 23) supplied 858,312 lots. HPD (updated December 1) supplied 187,127 registration rows, including 14 distinct shared registration IDs. Of 191,121 agent or corporate owner rows with corporation labels, 139,500 passed the organization filter. The local D1 import indexed 186,313 distinct BINs. For 2860 Grand Concourse, Bronx, AddressPoint 2029272 and footprint 311889 linked BIN 2017170 to BBL 2033050017. The Worker returned year 1929, 25 residential units, class D1 and HPD registration 207135. Replaying the query returned the same response.
