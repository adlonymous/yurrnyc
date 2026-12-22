# Development and deployment

`apps/api` builds an ES module Worker with esbuild. `packages/geospatial` owns the Effect schemas and WGS84 distance function. `alchemy.run.ts` declares a [private staging candidate](private-staging.md) with dedicated local state. The local development server uses Miniflare and does not provision resources. Restart `pnpm dev` after editing the Worker.

| Command | Purpose |
| --- | --- |
| `pnpm check` | Formatting, linting, strict TypeScript, Turbo build, Vitest and workerd integration tests |
| `pnpm test:benchmarks` | Offline catalog integrity and spatial reference replay |
| `pnpm test:e2e` | Playwright Chromium smoke test against a local Worker |
| `pnpm format` | Format source and configuration files |

Use `CHROMIUM_PATH` to select an existing browser. Set `SMOKE_URL` only to test an already deployed Worker. Local runs default to port 8787. The catalog tests check captured evidence, not live geocoder, portal pagination, or end-to-end ingestion. The distance suite runs the same geographic code as the Worker against independently calculated answers.

## GitHub Actions

Every PR and main push runs `verify` without Cloudflare credentials. Keep `ENABLE_PREVIEWS` and `ENABLE_DEPLOYMENTS` off. The legacy deployment and cleanup jobs expect different stages and public URLs. Only the [private staging workflows](private-staging.md) support this stack. They require a dedicated, restricted runner and default to disabled.

## Dependency notes

Keep Alchemy and its Cloudflare provider on matching versions. The pinned Alchemy beta uses transitive Distilled packages that declare Effect 4.1 peers while Alchemy requires 4.2, and a Cloudflare preset declares an older `unenv` peer. Verify the plan and deploy against a disposable stage before enabling production. Avoid forced dependency overrides without a deployment test.
