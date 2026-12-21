# 0003 — Use Cloudflare, Effect, and Alchemy

**Status:** Accepted

## Context

YurrNYC needs scheduled ingestion, spatial analysis, interactive queries, and repeatable deployment environments. The project requires Cloudflare-hosted infrastructure and typed application and infrastructure definitions.

## Decision

Use Cloudflare for hosted compute, storage, and application delivery. Use TypeScript and Effect for application services, contracts, and failures. Manage provisioning and deployment with Alchemy, orchestrated by GitHub Actions. Open-source processing tools may run inside Cloudflare Containers.

## Consequences

Verify the compatible Effect and Alchemy versions, provider coverage, and environment isolation with a minimal deployment. Benchmark spatial processing, storage, analytics, and tile serving before selecting their production implementations. Record any required exception in a separate decision.
