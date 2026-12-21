# 0002 — Isolate city and provider differences

**Status:** Accepted

## Context

NYC is the first deployment. Other jurisdictions may share a publishing platform while differing in local identifiers, legal definitions, source quality, and time conventions.

## Decision

Keep reusable source connectors separate from city packs. A city pack maps source records to shared entities and capabilities, supplies local rules, and declares coverage gaps. Consumers request capabilities. Preserve original classifications and location precision alongside normalized values.

## Consequences

New cities can reuse the query engine, map, and harness. Capabilities may remain partial or unavailable, and cross-city comparisons require explicit evidence that definitions align. A synthetic city fixture checks portability before a second city launches.
