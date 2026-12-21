# Engineering principles

These are requirements for implementation. The [development guide](development.md) describes current checks, workflows, and the external settings required for deployment.

## Application boundaries

- Use strict TypeScript and Effect for services, dependency injection, typed failures, and resource lifetimes. Validate external inputs at the boundary with Effect Schema.
- Separate retryable transport failures from invalid records, unsupported capabilities, missing coverage, and access denials. Bound retries and concurrency. Make durable job steps safe to repeat.
- Keep local mappings in city packs and source mechanics in provider connectors. Test the shared platform with a synthetic city from the first domain implementation.
- Route investigative reads through the shared query contract. Keep authoritative calculations out of browser rendering code and model prompts.
- Preserve original values and lineage through normalization. Version changes to metric definitions, geospatial rules, and status mappings.

## Delivery pipeline

Use GitHub Actions for checks and promotion, Alchemy for Cloudflare resources, and isolated state and credentials per environment. Pin dependencies and enforce the lockfile. Verify tool and runtime compatibility before adopting specific versions.

| Trigger | Required behavior |
| --- | --- |
| Local development | Run focused deterministic tests against fixtures. Keep live credentials optional. |
| Pull request | Check formatting, lint, types, tests, contracts, and build. Review infrastructure changes. Run preview smoke and browser tests for applicable trusted changes. |
| Preview close | Destroy isolated resources and check for leftovers. Provide a cleanup path for interrupted jobs. |
| Merge to `main` | Deploy to staging, exercise migrations, run smoke and regression suites, and retain the artifact and deployment identifiers. |
| Production approval | Promote the tested revision with reviewed environment settings. Run smoke tests, monitor errors, and halt or roll back on failure. |
| Scheduled | Check live source drift and freshness, rehearse imports, and run bounded benchmarks and model evaluations. |

Protect `main` with required checks. Untrusted contributions run without deployment secrets. Never give previews production writes, private investigation data, or shared mutable storage. Use least-privilege credentials and approval gates for destructive changes.

Test additive migrations before removing old fields. Treat application rollback, schema recovery, and data snapshot rollback as separate operations. Verify that the previous application version can read the current data during the rollback window.

## Privacy, rights, and observability

- Collect only the data needed for an investigation. Keep saved searches, preferences, and field notes private by default. Define retention and deletion policies before collecting user data.
- Aggregate demand by capability and coarse area. Avoid raw queries, exact addresses, and user identifiers in public demand reports. Suppress sparse groups that could reveal an individual search.
- Enforce provider access, spending, retention, replay, and redistribution rights. Display required attribution. Require explicit approval for charges outside an authorized budget.
- Track ingestion failures, quarantine counts, stale sources, query latency, errors, and model costs. Use opaque trace references and redact sensitive payloads across logs and third-party telemetry.

## Definition of done

A change includes validated contracts, explicit failure behavior, appropriate [tests](evaluation.md), and documentation of limitations. A bug fix includes a reproducing regression case. A new dataset also needs verified source metadata, identifiers, quality checks, sync behavior, rights, evidence links, and map handling. Operational changes require monitoring and a tested recovery path.
