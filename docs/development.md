# Development and deployment

`apps/api` builds an ES module Worker with esbuild. `packages/geospatial` owns the Effect schemas and WGS84 distance function. `alchemy.run.ts` declares the Worker and Cloudflare state store. The local development server uses Miniflare and does not provision resources. Restart `pnpm dev` after editing the Worker.

| Command | Purpose |
| --- | --- |
| `pnpm check` | Formatting, linting, strict TypeScript, Turbo build, Vitest and workerd integration tests |
| `pnpm test:benchmarks` | Offline catalog integrity and spatial reference replay |
| `pnpm test:e2e` | Playwright Chromium smoke test against a local Worker |
| `pnpm format` | Format source and configuration files |

Use `CHROMIUM_PATH` to select an existing browser. Set `SMOKE_URL` only to test an already deployed Worker. Local runs default to port 8787. The catalog tests check captured evidence, not live geocoder, portal pagination, or end-to-end ingestion. The distance suite runs the same geographic code as the Worker against independently calculated answers.

## GitHub Actions

Every PR and main push runs `verify` without Cloudflare credentials. It uploads the Worker bundle only after testing. The reusable deployment workflow downloads that artifact, runs Alchemy plan and deploy, reads the stage output, then runs browser smoke tests. Forks never enter preview deployment. Preview cleanup uses only the trusted default branch.

Deployment is disabled by default. Before enabling:

1. Require `verify` on `main`. Configure GitHub environments `preview`, `staging`, and `production`. Restrict staging and production deployments to `main`, require production approval, and require review of preview code before granting credentials. If an environment cannot be protected, leave its deployment switch off.
2. Use isolated Cloudflare accounts or equivalent least-privilege boundaries for untrusted previews and production. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets. The [Alchemy Cloudflare state store](https://alchemy.run/cloudflare/tutorial/part-5) can provision its own Worker and Durable Object; account for these during bootstrap. Verify the account's workers.dev subdomain.
3. Enable repository variable `ENABLE_PREVIEWS=true` for trusted same-repository PRs. Each PR uses `pr-<number>`. Closing the PR triggers stage destruction. If cleanup fails, confirm the PR number and state before running `pnpm exec alchemy destroy --stage pr-<number>` from a trusted checkout after `pnpm build`.
4. Set `ENABLE_DEPLOYMENTS=true` for automatic staging on `main`. To promote, run **Verify and release** manually on `main` with `promote` checked. That run tests the revision again and deploys the same build artifact to staging and production, subject to GitHub environment approvals.

On a failed smoke test, stop promotion. For rollback, revert the faulty change through a reviewed PR and promote the tested revision again. A code rollback does not restore state or data. Alchemy declares D1 migrations in `apps/api/migrations` and a private snapshot bucket. The [inspection importer](inspection-releases.md) currently targets local Miniflare only. Verify hosted migrations, ingestion and rollback before enabling deployments.

## Dependency notes

Keep Alchemy and its Cloudflare provider on matching versions. The pinned Alchemy beta uses transitive Distilled packages that declare Effect 4.1 peers while Alchemy requires 4.2, and a Cloudflare preset declares an older `unenv` peer. Verify the plan and deploy against a disposable stage before enabling production. Avoid forced dependency overrides without a deployment test.
