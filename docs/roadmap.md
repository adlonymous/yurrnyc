# Roadmap

See the [overlay backlog](overlay-backlog.md) for deferred environmental, physical, socioeconomic, demographic and development layers, plus parking and accessibility follow-ups.

## Phase 0 — Research and feasibility

### 0.1 — Establish documentation

Document the [product](vision.md), [architecture](architecture.md), [engineering principles](engineering-principles.md), [evaluation strategy](evaluation.md), and [decisions](decisions/README.md). This is the current repository baseline.

### 0.2 — Verify data sources

**In progress:** [Source catalog](../catalog/README.md), [address join study](research/geography.md), [source quality findings](research/source-quality.md), [NYCHA and free-text address tests](research/address-resolution.md), and [sync and rights review](research/sync-and-rights.md). Private listing validation, full release comparisons, and publisher-specific terms remain open.

Build a machine-readable inventory of NYC and OpenStreetMap sources. Begin with address resolution, building footprints, PLUTO, HPD complaints and violations, rodent inspections, and 311. Expand to the remaining [product domains](vision.md#questions-to-support), including parking and recreation.

For each source, capture:

- Publisher, canonical URL, stable identifier, API or download method, data dictionary, and verification date.
- Schema, primary keys, join paths, update and deletion semantics, and sample records where permitted.
- Record count, storage estimate, geographic precision, time coverage, and refresh cadence.
- Measured missingness, duplicate rates, ambiguous matches, and join coverage on documented samples.
- License, attribution, privacy, caching, retention, and redistribution restrictions.
- Capabilities supplied, limits, remaining demand, and potential alternatives.

**Exit:** A reviewer can reproduce a sample address-to-building-to-event join, inspect unresolved matches, and distinguish verified coverage from open questions.

### 0.3 — Benchmark Cloudflare feasibility

**In progress:** [Hosted D1 and R2 results](research/cloudflare-spatial-results.md) and the [citywide D1 follow-up](research/citywide-serving.md) cover the [five-borough spatial reference](research/spatial-benchmark.md). Next, test sustained mixed load and versioned updates. Include the [tied timestamp pagination case](research/sync-and-rights.md#fixed-window-pagination-test) in ingestion tests.

Use representative dense and sparse locations, multi-building lots, and events near radius boundaries. Test 100, 250, and 500 meters over up to five years of available history. Compare matching IDs with an independent exhaustive calculation.

Measure cold and warm latency, data scanned, CPU, memory, ingestion duration, and projected monthly costs under documented usage assumptions. Test interactive queries separately from bulk transformations and map delivery.

Validate Effect and Alchemy compatibility with required Cloudflare bindings, isolated environments, deployment, and cleanup. Record unsupported features and fallback options. Establish the CI baseline before committing executable experiments.

**Exit:** Reproducible results support a storage and query strategy, or identify specific blockers.

### 0.4 — Finalize the initial architecture

Record chosen services, entity and capability contracts, geographic semantics, snapshot retention, and performance budgets in decision records. Document rejected alternatives and the conditions for revisiting each choice.

## Delivery phases

| Phase | Deliverable | Completion check |
| --- | --- | --- |
| 1. Engineering foundation | TypeScript workspace, Effect services, Alchemy environments, CI/CD, observability, and test fixtures | A minimal Worker passes checks, deploys to an isolated preview, promotes through staging, and can be rolled back. |
| 2. Ingestion | Registry, reusable connectors, scheduled sync, validation, provenance, and snapshots | Replaying an import produces no duplicates; a failed refresh leaves the previous release usable. |
| 3. Unified data plane | NYC identity resolution, spatial and temporal queries, housing and sanitation history | An address investigation returns independently verified IDs, evidence, and coverage warnings. |
| 4. Map explorer | Self-hosted basemap, overlapping layers, radius and date controls, saved investigations | Reopening a saved query restores its filters and results. Features reconcile with records. |
| 5. Expanded coverage | Construction, roadwork, safety, parking, transit, recreation, amenities, ownership, rent regulation, and environment | Each capability ships with verified mappings, coverage limits, tests, and a map representation where applicable. |
| 6. Investigation tools | Visual exploration, read-only MCP tools and optional local rule-based chat. Evaluate a built-in LLM only if it improves renter decisions beyond the visual workflow. | Renters can investigate without a model. Clients can replay pinned map queries and cite the same records. |
| 7. Evaluation experiments | Model and tool comparisons, feedback from viewings, and regression tracking | Replay shows changes in accuracy, usefulness, latency, and cost against a pinned baseline. |
| 8. Marketplace | Demand catalog, verified submissions, bounties, licensed providers, and metered access | A request can be fulfilled under explicit quality, licensing, privacy, and spending controls. |

Testing starts with the first executable change. Phase 7 expands the harness as real investigations accumulate. Support a second real city after the shared interfaces work for NYC and a synthetic city.
