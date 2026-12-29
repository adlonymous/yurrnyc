# City Code Mode

The stdio and Streamable HTTP transports expose two tools. `search` discovers available data and `execute` runs JavaScript against the read-only `nyc` SDK. Use only with trusted internal clients. A client may forward queries and results to a model provider. Follow the [data rights and attribution rules](mvp-rights.md), including the restrictions on OSM data.

## Connect

Use Node 24.11.1+ and install with `pnpm install --frozen-lockfile`. Configure your client with absolute paths:

```json
{
  "mcpServers": {
    "yurrnyc-city": {
      "command": "node",
      "args": ["/absolute/path/to/yurrnyc/scripts/city-mcp.ts"]
    }
  }
}
```

`pnpm --silent mcp:city` starts the same transport from the repository root. `pnpm mcp` still starts [v1](mcp.md).

### Private Streamable HTTP

Generate a shared secret in a private shell. Configure the client with the same secret via its secret store.

```sh
export YURRNYC_MCP_TOKEN="$(node -p "require('node:crypto').randomBytes(32).toString('base64url')")"
pnpm mcp:city:http
```

Connect a native MCP client to `http://127.0.0.1:8790/mcp` with `Authorization: Bearer <token>`. Override the port with `YURRNYC_MCP_PORT`. Each POST has its own MCP server and JSON response. Notifications receive an acknowledgement. There are no persistent sessions or GET streams. Browser origins, alternate Host headers, batches and bodies over 128,000 bytes are rejected. Three sandbox slots are shared across clients.

The local transports use QuickJS on the Node host that holds the private SQLite index.

### Cloudflare staging

Use Streamable HTTP at `https://yurrnyc-mcp-staging.adlonymous.workers.dev/mcp` with `Authorization: Bearer <token>`. The client credential is stored in `.alchemy/city-mcp-token` on the deployment host. Use your client's secret store. Never give a client the Basin credentials or the explorer service key.

Following the [Cloudflare Code Mode pattern](https://cloudflarepatterns.com/patterns/cloudflare-workers-code-mode), each program runs in a fresh Dynamic Worker with no outbound network or application secrets. Discovery gets the catalog. Execution gets a read-only RPC capability. The parent validates each read, queries Basin SQL or calls the private staging API, and records provenance. Hosted limits are 100 ms of guest CPU, 20 seconds elapsed, 16 SDK reads, 64 KB of output and 128 KB including evidence metadata. Each radius predicate first retrieves up to 1,001 bounding-box candidates. More than 1,000 fails explicitly; otherwise the parent computes exact WGS84 distances before filtering and aggregating. Reduce the radius if necessary. Some SQL operations can hit Basin's resource limits.

To publish a new release, configure `CLOUDFLARE_ACCOUNT_ID`, a deployment `CLOUDFLARE_API_TOKEN`, `CITY_BASIN_PUBLISH_TOKEN` (bucket item and catalog write), and `CITY_BASIN_SQL_TOKEN` (Basin SQL read with catalog and bucket item read). The `yurrnyc-mcp-staging` bucket needs an enabled Basin catalog with a valid storage credential. Store the query-only token in `.alchemy/city-basin-read` with mode 0600. Use the staging host with its existing private API state and service key.

```sh
umask 077
uv run --no-project --with 'pyiceberg[pyarrow,sql-sqlite]==0.12.0' python scripts/publish-city-basin.py
python3 scripts/deploy-city-staging.py
python3 scripts/deploy-city-staging.py --apply
node scripts/check-city-staging.ts
```

Publication creates a namespace derived from the SQLite file digest. Keep the input file unchanged during publication. Repeating the command skips committed tables and checks their counts. The Worker embeds the verified manifest and only uses the selected namespace. Earlier releases remain in R2 until explicitly retired. Revoke expired publisher credentials and rotate the shared client credential by replacing its private file, redeploying and updating connected clients.

### Data sources

The server supports two independent data sources:

- **Citywide analysis** uses `.alchemy/city-index.sqlite` relative to the repository. Set `YURRNYC_INDEX` to select another private projection. The Worker can be offline.
- **Investigations** use the five [v1 methods](mcp.md#tool-calls) through the local Worker. Start `pnpm dev` with the required extracts and set `YURRNYC_PORT` if needed. No city index is required. Worker releases can differ from the index. Compare the pins before combining results.

To rebuild the index, supply the application SQLite file from an imported, persisted local Miniflare D1 instance. Use the database with `hpd_releases`, not `metadata.sqlite`. The transient `pnpm dev` database is not persisted. The builder requires Python 3.11+ with SQLite 3.38+, published addresses, properties, HPD, 311 and inspections. It includes available neighborhood layers and the local StreetEasy history if built with `pnpm build:streeteasy`.

```sh
pnpm build:city-index /absolute/path/to/application.sqlite
```

The builder reads the latest published revision of each dataset in a single read transaction and replaces the private index on success. Allow several GB of free space. Keep the index out of Git and public assets. Retain a copy to replay older snapshots.

## Query examples

Call `search` with `{"query":""}` for the catalog, `{"query":"landlord"}` for organization data or `{"query":"service_requests"}` for a Worker method schema. Pass each example below as the string `code` to `execute`.

For programmable discovery, pass `code` alone to `search`. The sandbox receives metadata, including `catalog.methods` with their input schemas and `catalog.querySchema` when the index exists. It has no record access. For example:

```js
async catalog => catalog.tables.filter(t => t.fields.includes("bin")).map(t => t.name)
```

`execute` accepts an async arrow function such as `async nyc => (await nyc.query({from:"housing",count:true})).rows` or a function body as below. Both tools return program output under `result`.

**Which buildings in ZIP 11226 have the most open class C violations at extraction?**

```js
const top = await nyc.query({
  from: "housing",
  matching: { from: "addresses", on: "bin", where: [["zip", "=", "11226"]] },
  where: [["violationClass", "=", "C"], ["violationStatus", "=", "Open"]],
  groupBy: ["bin"],
  limit: 10,
})
return top.rows
```

`matching` tests membership across the entire filtered table before aggregation. A building with multiple addresses contributes each violation once. To investigate a registered agent, replace `matching` with `{from:"organizations",on:"bin",where:[["role","=","agents"],["organization","=",label]]}` using a label from the index. Name matches are leads. Registration roles, ownership and current management are separate claims.

**Compare nearby reports and inspection outcomes in the same year.**

```js
const within = { latitude: 40.870331, longitude: -73.890127, radiusMeters: 250 }
const where = [["date", ">=", "2025-12-01"], ["date", "<", "2026-12-01"]]
const reports = await nyc.query({ from: "requests", within, where, groupBy: ["topic"] })
const visits = await nyc.query({ from: "inspections", within, where, groupBy: ["result"] })
return { reports: reports.rows, visits: visits.rows }
```

`within` uses inclusive WGS84 distance up to 5 km from a point. It measures straight-line distance. Coordinates may be approximate. Date filters use NYC calendar days. Check each release’s coverage and exclusions before interpreting an empty result.

**Compare monthly published rents.**

```js
return (await nyc.query({
  from: "market",
  where: [
    ["report", "=", "medianAskingRent_OneBd"],
    ["area", "contains", "neighborhood:Brooklyn:"],
    ["month", "=", "2026-11"],
  ],
  orderBy: ["value", "asc"],
  limit: 5,
})).rows
```

Cite StreetEasy. Use `groupBy:["report"]` to discover series. Blank or negative observations are excluded. Asking rent differs from paid rent.

## Limits and evidence

Use an async function body with `return`, plain JavaScript and JSON values. Each execution runs in a fresh QuickJS WebAssembly runtime in a disposable subprocess. Guest code has no Node APIs, filesystem, network or arbitrary SQL. The host validates each read. A failed read aborts the program. Limits: 16 reads, 20 seconds, 32 MiB guest heap, 64 KB result and 128 KB including source metadata.

`nyc.query` returns at most 200 rows (default 50). Check `truncated`. Use `count:true`, `distinct:"complaintId"` or `metric:["sum","residentialUnits"]` to aggregate all matches before limiting. `groupBy` alone counts rows. HPD problem rows can share a complaint ID. For Worker results, use `total` and `summary` once and follow `nextArguments` for more evidence.

The host appends `sources` even when the program only returns derived values. Cite the relevant query ID, release, source IDs and limitations. Reuse the returned `query` in `nyc.query` to check pins. Keep the program for multi-query replay: the query IDs identify individual reads, not the JavaScript calculations.
