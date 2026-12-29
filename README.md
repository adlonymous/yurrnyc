# YurrNYC

YurrNYC helps renters investigate an apartment before traveling to a viewing. Enter an address, explore nearby conditions on a map, and ask follow-up questions about what changed, what the records establish, and what to check in person.

**Status: Local [map explorer](docs/map-explorer.md) and [Ask YurrNYC](docs/map-explorer.md#ask-yurrnyc).** The Effect Worker supports [NYC street addresses](docs/address-investigations.md), [building complaints and violations](docs/hpd-history.md), [nearby 311 service requests](docs/service-requests.md), [rodent inspections](docs/inspection-releases.md), health and WGS84 distance. Hosted application deployments remain disabled.

## Run locally

For MCP clients, use [City Code Mode](docs/city-mcp.md) for citywide analysis or [MCP v1](docs/mcp.md) for five individual investigation tools. Visual investigations require no language model.

Use Node 24.11.1+ (24.x) and pnpm 10.34.10. No credentials or live NYC requests are needed.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm evaluate
pnpm exec playwright install chromium
pnpm test:e2e
pnpm dev
```

Visit `http://127.0.0.1:8787/health` or request a distance in meters:

```sh
curl http://127.0.0.1:8787/v1/distance \
  -H 'Content-Type: application/json' \
  -d '{"origin":{"latitude":40.75,"longitude":-73.99},"destination":{"latitude":40.751,"longitude":-73.99}}'
```

`pnpm test:benchmarks` runs the offline research checks. See [development and deployment](docs/development.md) for the release process.

## Start here

| Document | Use it to |
| --- | --- |
| [Vision](docs/vision.md) | Understand the renter's questions, product scope, and limits of public records. |
| [Architecture](docs/architecture.md) | Follow an investigation from source records to map features and agent claims. |
| [Roadmap](docs/roadmap.md) | Find the next task and the evidence needed to complete each phase. |
| [Engineering principles](docs/engineering-principles.md) | Review development, CI/CD, privacy, and release requirements. |
| [Evaluation](docs/evaluation.md) | Define test cases, measure regressions, and incorporate feedback from visits. |
| [Decision records](docs/decisions/README.md) | Check which choices are settled and which need experiments. |

## First milestone

Given a NYC address, identify the building and show its housing history alongside events within 250 meters. A renter should be able to select a claim, see the matching records on the map, and inspect the source and date of each record. Unmapped records and gaps in coverage must remain visible.

The [residential address study](docs/research/address-resolution.md), [sync and rights review](docs/research/sync-and-rights.md), and [spatial benchmark](docs/research/spatial-benchmark.md) establish initial reference cases. See the [hosted D1 and R2 comparison](docs/research/cloudflare-spatial-results.md) or run `pnpm bench:spatial` for the offline version.
