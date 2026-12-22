# Versioned inspection investigations

The first local release uses NYC Open Data rodent inspections (`p937-wjvj`). It includes 1,109,871 geolocated inspections from December 1, 2021 through November 30, 2026. The original coordinate filter excluded 27,358 records. Inspection outcomes are absent from this extract. A count cannot establish infestation.

## Replay and serve

Use the five original CSV files described in the [citywide study](research/citywide-serving.md#replay). Set `NYC_CITY_DIR` to their directory. These private files are outside Git. A new portal download may change ordering or content; the frozen importer rejects any byte changes. Review a new extract and independently verify its reference cases before registering another release.

```sh
pnpm replay:inspections
pnpm dev
```

Each command uses its own ephemeral Miniflare storage. Replay verifies all 15 independent ID digests over 56 evidence pages. The development server imports on startup when `NYC_CITY_DIR` is set. Without it, investigations return 503. `pnpm check` uses synthetic records, including tied timestamps, interrupted publication and replay across refreshes.

```sh
curl http://127.0.0.1:8787/v1/investigations \
  -H 'Content-Type: application/json' \
  -d '{
    "city":"us-ny-nyc",
    "capability":"rodent_inspections",
    "area":{"origin":{"latitude":40.811374,"longitude":-73.957138},"radiusMeters":500},
    "period":{"fromInclusive":"2021-12-01","toExclusive":"2026-12-01"}
  }'
```

The example returns 7,192 inspections. Use an integer radius of 100–500 meters. WGS84 distance is inclusive. Dates are NYC local calendar dates with an exclusive end. The API accepts at most 8 KiB of JSON. Unknown fields, including unsupported outcome filters, return 400. An unknown snapshot returns 404, a period beyond coverage returns 422, and missing releases or storage errors return 503.

The response contains `queryId`, normalized `query`, `semanticVersion`, `snapshot`, `total`, `warnings`, `evidence` and `nextCursor`. Each evidence item includes `sourceId`, local `inspectedAt`, `location` and unrounded `distanceMeters`. For the next page, POST `{ ...response.query, cursor: response.nextCursor }` until the cursor is null. Pages contain up to 250 records ordered by grid key, then source group and event insertion order. The cursor binds the offset to the query, semantics and snapshot. It conveys no authorization. Save `query` to replay the pinned result.

## Publication guarantees and limits

The Node importer validates source hashes, coverage, IDs, coordinates, timestamps and row counts. It archives the original bytes under `inspections/<snapshotId>/<zero-based file index>.csv` in R2 and stages D1 cells by snapshot. Only a final D1 manifest insert exposes a complete index. Replaying an existing release leaves the latest revision unchanged. Failed staging may leave unreachable cells and objects; retries reuse them. Serialize imports because the newest successful publication becomes the default.

The snapshot ID hashes the source manifest and transformation version, excluding import time. The frozen snapshot is `e039b621702ee99b912bcf3216d41f1645bd86f99d5c333f65af8ee2622e138e`. Source retrieval timestamps were unavailable; `importedAt` describes local publication. The query Worker only receives the D1 binding. No public write route exists.

This batch importer holds the extract in Node memory. Hosted ingestion, scheduled refreshes, retention, source rights review and production access controls remain open. No live synchronization runs during API requests.
