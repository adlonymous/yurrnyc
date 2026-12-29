# YurrNYC MCP v1

The MCP server runs over stdio and calls the same local Worker as the map. It has no model dependency, API key or listening port. The optional map chat uses local rules.

## Connect a client

1. Install the workspace with Node 24 and `pnpm install --frozen-lockfile`. Start `pnpm dev` with the [local data directories](map-explorer.md#prepare-the-data) for the tools you need. Wait for “YurrNYC listening”. MCP does not need basemap geometry. Coordinate searches can run without the address index.
2. Add a stdio server to the MCP client. For clients using `mcpServers`, replace the example absolute path below. Use an absolute Node 24 executable path if the client has a different PATH.

```json
{
  "mcpServers": {
    "yurrnyc": {
      "command": "node",
      "args": ["/absolute/path/to/yurrnyc/scripts/investigation-mcp.ts"]
    }
  }
}
```

The client starts the process. From the repository root, `pnpm --silent mcp` also starts the stdio transport. Keep stdout reserved for MCP. The only upstream is `http://127.0.0.1:8787` (`/v1/investigations`, `/v1/neighborhood`, `/v1/properties`); set `YURRNYC_PORT` on the MCP process to match a custom Worker `PORT`.

Use a trusted client. It receives the address, coordinates and retrieved records and may send them to its own provider. Omit apartment numbers and personal information. The server does not read browser state or chat history.

## Tool calls

Use **Pinned investigation query** in the map’s records dialog as arguments to the tool named by `capability`. The query covers the entire API selection, which may be broader than the subset displayed in a marker or chat citation. Alternatively, start with these examples:

**`housing_conditions`** — exact building history. Complaint IDs can span several problem rows. A violation marked open reflects status at extraction.

```json
{"area":{"origin":{"address":"2860 Grand Concourse, Bronx"}}}
```

**`service_requests`** — neighborhood reports within 100–500 meters. Omit `topic` for all four categories, or choose `noise`, `illegal_parking`, `street_conditions` or `sanitation`.

```json
{"area":{"origin":{"address":"2860 Grand Concourse, Bronx"},"radiusMeters":250},"topic":"noise"}
```

**`rodent_inspections`** — inspections within 100–500 meters. New releases include visit outcomes; earlier extracts lack them. Nearby inspections cannot confirm current conditions at the address. Both 311 and inspection tools accept an address or coordinates.

```json
{"area":{"origin":{"latitude":40.870331,"longitude":-73.890127},"radiusMeters":250}}
```

**`building_facts`** — use `{"origin":{"address":"2860 Grand Concourse, Bronx"}}` for PLUTO lot facts and HPD organization roles. Cite the returned lot, registration and release. Missing names or links can reflect filtering or conflicting parcels.

**`neighborhood`** — use `{"origin":{"address":"2860 Grand Concourse, Bronx"},"layer":"transit","radiusMeters":250}`. Layers are `transit`, `recreation`, `amenities`, `construction`, `roadwork`, `parking` and `incidents`. Preserve manifest limitations and source credits. See [data rights](mvp-rights.md) before sharing results. Undated inventory ignores the period. A missing period cannot establish zero incidents.

The default `period` is `{"fromInclusive":"2025-12-01","toExclusive":"2026-12-01"}` in NYC local time. Inspections also cover earlier years from December 2021. For HPD trends on the three-year release use `2023-12-01` as the start date. For a follow-up, reuse the returned `query`, including the snapshot and selected address point, changing only the intended filters. For a different capability, reuse the resolved origin and period, omitting the previous dataset’s snapshot ID.

`total` and `summary` (when provided) cover the whole query. Each call returns up to 20 evidence rows. Pass `nextArguments` unchanged to the same tool until null. Never add page totals. Cite `queryId`, dataset, source ID and HPD `kind` where applicable. HPD problems use `ygpa-z7cr`, violations `wvxf-dwi5`. Preserve warnings and distinguish building evidence from nearby reports.

Errors return `isError`. For a 409, ask the renter to select an entrance and retry with the returned `addressVersion` and chosen `addressPointId` inside `area.origin`. A missing release, unresolved link or out-of-coverage period cannot establish zero matches.
