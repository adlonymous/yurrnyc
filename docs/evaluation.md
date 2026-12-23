# Evaluation strategy

The harness should answer two questions independently: **Did we retrieve and interpret the right evidence? Did it help the renter decide what to do?** User satisfaction cannot override a factual error.

## Test suites

Run `pnpm evaluate` for the offline [Housing Connect benchmark](../catalog/evaluation/README.md).
CI replays the same pinned Worker inputs and uploads `coverage/investigations.json`.
Use the report to distinguish address misses, answer failures, missing citations and unsupported questions.
Renter usefulness still needs observation with people actively looking for apartments.

Use **1911 Albemarle Rd, Brooklyn** (BIN 3117134, BBL 3051000080) as the single-address regression benchmark. Run `CITYWIDE=1 SMOKE_URL=http://127.0.0.1:8794 pnpm exec playwright test tests/e2e/albemarle.spec.ts` against the December 2026 local releases. It checks address resolution, property and HPD evidence, and all nearby layers at 100, 250 and 500 meters. The expected counts capture a reproducible baseline, not independent verification of real-world conditions.

| Suite | Representative checks |
| --- | --- |
| Unit and contract | Parse agency schemas, preserve unknown statuses, validate query inputs, and distinguish missing coverage from zero results. |
| Property-based | For fixed filters and origin, a larger radius includes every earlier match. Re-ingestion is idempotent. Pagination preserves the full ID set. |
| Data quality | Detect drift, duplicate IDs, missing fields, invalid geometries, stale releases, and sudden drops in join coverage. |
| Geographic and temporal | Compare indexed queries with exhaustive reference results. Test boundary inclusion, daylight saving changes, and incomplete historical coverage. |
| Integration | Exercise Worker bindings, interrupted imports, retries, snapshot publication, authorization, and preview cleanup. |
| Cross-consumer | Compare matching IDs across the API, map, and agent. Reconcile totals, unmapped records, clusters, and evidence links. |
| Browser | Search an address, toggle overlapping layers, change dates, inspect records, restore a saved query, and follow an agent citation. |
| Portability | Execute the same contracts against NYC and a synthetic city with different identifiers, timezone, terminology, and missing capabilities. |
| Performance | Measure cold and warm latency, cost, and resource consumption on dense and sparse areas. |
| Agent | Check investigation coverage, evidence grounding, uncertainty, relevance, cost, and unsupported claims. |

Planned tooling: Vitest with Effect testing utilities, fast-check, Workers runtime integration tests, and Playwright. Confirm compatible versions in Phase 0. Routine CI uses deterministic fixtures. Run live API checks and paid inference separately with explicit budgets.

## First regression fixture

Use the [rodent inspection query](architecture.md#worked-example-rodent-inspections) with a synthetic source. The sample dates are local to the selected city. All rows except E have the requested outcome.

| Inspection ID | Distance | Inspection date | Expected |
| --- | ---: | --- | --- |
| A | 100 m | 2025-01-01 | Include |
| A (duplicate import) | 100 m | 2025-01-01 | Count once |
| B | 250 m | 2025-12-31 | Include |
| C | 251 m | 2025-06-01 | Exclude: beyond radius |
| D | 200 m | 2026-01-01 | Exclude: end date is exclusive |
| E | 125 m | 2025-04-02 | Exclude: passed inspection |
| F | Unknown | 2025-07-01 | Unresolved location; disclose spatial coverage limit |

The expected ID set is `{A, B}`. Verify it independently before comparing consumers. The map and summary must account for two inspections even if a cluster shows one marker. The agent may describe two inspection findings. The evidence cannot establish that the target apartment has rats today.

Expand with verified cases for Queens hyphenated addresses, alternate entrances, multiple buildings on one lot, recurring winter complaints, reopened cases, and building-level rent regulation evidence.

## Investigation experiments

1. Pin source snapshots, semantic versions, reference time, user question, permissions, and expected evidence. Store permitted fixtures or mark replay restrictions.
2. Record model, prompt, tool and code versions, tool calls, query references, citations, duration, and cost. Keep private inputs out of shared fixtures.
3. Assert IDs, totals, status, scope, and citations deterministically. Use rubric-based grading and human review for explanation quality and follow-up questions.
4. Compare candidate and baseline on identical cases. Report per-case regressions and repeat variable model runs. Record retrieval failures separately from reasoning errors.
5. Block release on fabricated records, wrong-building attribution, unsupported legal conclusions, unauthorized access or charges, and inconsistent canonical results. Define measurable performance budgets from benchmarks.

## Learning from apartment visits

With consent, record what the renter asked, learned, or discovered was missing. A viewing observation can identify a useful new question without establishing a historical fact. Review discrepancies, classify them as source, coverage, query, interpretation, or presentation issues, and add a regression case or demand entry. Revisit unmet questions when a new source is published.
