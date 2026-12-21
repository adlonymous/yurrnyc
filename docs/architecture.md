# Architecture

**Design status:** The boundaries below are agreed. Storage layouts, service sizing, and spatial execution strategies require [Phase 0 experiments](roadmap.md#03--benchmark-cloudflare-feasibility).

```text
Map explorer          Investigative agent          Evaluation harness
     └────────────────────────┼────────────────────────────┘
                   Shared query contract
                            │
        Entity resolution · spatial and temporal rules
             metrics · evidence · access policies
                            │
                 Published data snapshots
                            ↑
             Normalization and quality checks
                            ↑
                Versioned source records
                            ↑
          Public, community, and licensed providers
```

## Boundaries

| Component | Owns |
| --- | --- |
| Provider connector | Authentication, pagination, retries, source schema, extraction, and update detection. Reuse connectors such as Socrata across cities. |
| City pack | Jurisdiction, timezone, address resolution, identifier mappings, local classifications, regulations, available capabilities, and verified fixtures. |
| Shared data plane | Canonical entities, source lineage, snapshot publication, spatial and temporal predicates, metric definitions, access control, and query results. |
| Applications | Map interactions, conversation, saved investigations, and evidence inspection. Both applications use the same typed client. |
| Evaluation harness | Replay, comparison with independent expected answers, and investigation traces. |

The core represents buildings, parcels, addresses, units, facilities, street segments, events, and parties. Store local identifiers with their issuing system, match method, confidence, and validity dates where known. NYC's BIN, BBL, and HPD building ID belong in the NYC mapping. Preserve ambiguous links and original classifications.

## Publishing data

1. Capture source records, metadata, retrieval time, and checksums where licensing permits.
2. Validate schemas and normalize identifiers, geometries, and dates. Preserve the source record ID and transformation version.
3. Check duplicates, join coverage, geometry validity, and freshness. Quarantine failed releases so the last good snapshot remains usable.
4. Publish a manifest referencing immutable dataset versions, indexes, and compatible semantic definitions. Expose each source's coverage and update time; publication does not imply all agencies updated simultaneously.
5. Pin a manifest for each investigation. Refreshing creates a new revision. Recheck authorization on access, including replay.

Keep event time, report time, source updates, ingestion time, and observed status changes distinct. Support historical status only when the source or captured versions establish it.

## Worked example: rodent inspections

**Question:** “Which inspections found active rat signs within 250 meters last year?”

Resolve the address and the local calendar year once. The following illustrative query uses synthetic IDs and a normalized outcome whose mapping must be verified against the source.

```json
{
  "city": "us-ny-nyc",
  "capability": "rodent_inspections",
  "area": {
    "origin": "address:example",
    "radiusMeters": 250
  },
  "period": {
    "field": "inspectedAt",
    "fromInclusive": "2025-01-01",
    "toExclusive": "2026-01-01",
    "timezone": "America/New_York"
  },
  "filters": { "outcome": "active_rat_signs" },
  "snapshotId": "example-release-1",
  "semanticVersion": "1"
}
```

The engine records the resolved origin and applies an inclusive distance boundary. It deduplicates by inspection identity. A spatial index may retrieve candidates; the canonical distance test determines membership. Records lacking a usable location cannot be assumed to fall inside the radius. Report that limitation separately from matched records that cannot be rendered.

The result carries a query ID, normalized parameters, version references, matching record IDs, total, evidence, and warnings. The map, summary, paginated records, and agent citations are projections of that result. Count inspections separately from unique lots. Clusters and tile boundaries must preserve underlying identities.

Selecting a result restores its query. Changing a filter creates a new query. Cache keys include the normalized query, dataset and semantic versions, representation, and authorization scope. A saved investigation retains references to earlier queries.

## Supply and demand

Each capability describes a question the platform can answer. Track geographic coverage, granularity, precision, freshness, methodology, verification, rights, and cost separately. Availability varies by area, time, and access rights.

When a capability is missing or partial, record the unmet requirement separately from the current result. For example, a public court inventory can satisfy location queries while leaving hoop condition unknown. Distinguish missing coverage from an outage, denied access, or zero matches.

Group equivalent requests using coarse geography and a structured capability definition. A future bounty or commercial provider can target that definition with a schema, collection method, verification criteria, license, and price. Enforce spending limits and redistribution terms before retrieval. Disclose when a provider forbids caching or replay.

## Deployment direction

TypeScript and Effect define application services and contracts. Alchemy manages Cloudflare infrastructure. Candidate service assignments:

| Workload | Initial candidates |
| --- | --- |
| Scheduled extraction and retries | Workers, Cron Triggers, Workflows, Queues |
| Snapshots, metadata, and analytics | R2, D1, Basin Catalog and Basin SQL |
| Geographic processing | Workers, H3 candidate indexes, DuckDB Spatial in Containers |
| Map | React, MapLibre, Workers Static Assets, OpenStreetMap-derived PMTiles on R2 |
| Agent and session state | Agents SDK, Durable Objects, Workers AI, AI Gateway |

Basemap tiles provide visual context. Any OpenStreetMap feature used as evidence must enter the versioned data plane. Verify attribution and redistribution obligations before publishing derived data or tiles.
