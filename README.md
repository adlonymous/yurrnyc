# YurrNYC

**Open intelligence for NYC.** YurrNYC connects public records, housing markets and 3D maps so you can investigate an apartment, compare two blocks or study how New York builds housing.

[Open the public map](https://yurrnyc.kernux.org/)

## One block, two very different buildings

On Dorchester Road in Brooklyn, two neighboring tax lots differ in area by just 152 square feet. Both are zoned R4A today. One has 12 times as many homes as the other.

| | 1715 Dorchester Road | 1725 Dorchester Road |
| --- | ---: | ---: |
| Recorded homes | 2 | 24 |
| Lot area | 5,270 sq ft | 5,422 sq ft |
| Approximate year built | 1899 | 1930 |
| Floors | 2.5 | 6 |

The difference shows up in [NYC Planning’s PLUTO records](https://data.cityofnewyork.us/d/64uk-42ks). [Current zoning](https://data.cityofnewyork.us/d/fdkv-4t4z) alone can’t explain it. Which rules applied when each building went up? Did later alterations change the number of homes? Those questions point to the next records to investigate.

## Explore the city

### [Explore](docs/map-explorer.md) · `/map`

Search an address to see building history, nearby transit and neighborhood conditions. Check whether heat complaints recur each winter, then compare asking rents across neighborhoods using StreetEasy’s monthly data. Save addresses to a shortlist and take specific questions to a viewing.

### [Development](docs/development-map.md) · `/development`

Switch between homes per lot, homes per acre, year built, land use, zoning and built floor area ratio (FAR). In 2D, colors follow tax lot boundaries. In 3D, they follow the buildings. Several buildings can share a lot, so the home count applies to the entire lot.

### Analysis

Open **Analysis** alongside either map. Select a lot, choose **Pin to compare**, then select a second lot. Expand the sources to check the records or try a hypothetical FAR to see how it changes floor area. The calculator doesn’t determine what the city would permit.

The public site and this branch can differ while new features are under review on private staging.

## Reading the evidence

YurrNYC keeps building records separate from nearby reports. A 311 call down the street tells you what someone reported in the area. An HPD violation identifies an agency finding at a specific building. A closed complaint alone doesn’t verify a repair.

[Address investigations](docs/address-investigations.md) explain how an address maps to a building. [Map layer policy](docs/map-layer-policy.md) explains why some records appear on individual footprints and others appear as neighborhood patterns. Check the dates and coverage before comparing places: a gap in reporting can look like a quiet month.

## Run locally

Use Node.js 24.11.1 or later in the 24.x series and pnpm 10.34.10.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:8787](http://127.0.0.1:8787/) or check [the Worker’s health endpoint](http://127.0.0.1:8787/health). The local server uses Miniflare and requires no Cloudflare credentials. A fresh clone starts the app without the full citywide datasets. The [map build guide](docs/map-explorer.md) and [development data guide](docs/development-map.md) cover the separate imports and tile builds.

```sh
pnpm check
pnpm evaluate
pnpm exec playwright install chromium
pnpm test:e2e
```

`pnpm check` runs formatting, lint, type and integration checks. `pnpm evaluate` replays sample investigations. Browser tests that require citywide releases run only when explicitly enabled.

## Query the data

The map works without a language model. For MCP clients, [City Code Mode](docs/city-mcp.md) exposes `search` and `execute` for read-only citywide analysis. [MCP v1](docs/mcp.md) provides five tools for individual investigations.

The API runs on Cloudflare Workers with TypeScript and Effect. D1 stores indexed records, R2 holds larger map and history files, and Alchemy manages infrastructure. See the [architecture](docs/architecture.md) for how source records reach the map and the [production guide](docs/production.md) for how a verified staging release is promoted.
