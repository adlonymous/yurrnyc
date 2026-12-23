# Private staging runbook

The Alchemy `YurrNYCPrivate` stack accepts only `staging-<first 16 hex digits of approved manifest SHA-256>`. Each candidate has its own D1 database, R2 bucket and origin Worker. By default there is no browser URL. The optional pilot gateway below is separate from the automated workflow.

## Owner-only pilot

For the first pilot the owner authorized the current local branch and isolated resources on the connected Workers Paid account. This exception applies only to the manual pilot. No public origin, DNS changes, plan changes, shared infrastructure edits or automatic promotion are authorized.

1. Protect the exact `yurrnyc-staging.adlonymous.workers.dev` hostname in Cloudflare Access before enabling the gateway. Verify that its only reusable policy allows the owner's individual login email. Never broaden a shared policy to add testers. Record the application audience and verify the team issuer `https://adlonymous.cloudflareaccess.com`. Access is configured separately in the dashboard.
2. Use a private shell, pinned staging account and current authorized Cloudflare credentials. Keep Alchemy state and the service key on protected storage. Supply `STAGING_GATEWAY_HOST` with that exact hostname, `STAGING_ACCESS_AUD` with the Access application audience, `STAGING_OWNER_SHA256` with the digest of the lowercased email, `STAGING_GATEWAY_KEY` with the private random key and `STAGING_KEY_SHA256` with its digest. Never put raw credentials in command arguments or source files. The gateway key is a Worker secret. All four gateway variables are absent from the automated workflow.
3. Verify the candidate restore and review the plan. A new pilot creates the database, bucket, origin and gateway. Stop if the gateway name is already used by another stage. Never run a plan that would remove an active gateway by omitting its variables. The origin has no browser endpoint. The gateway requires a valid Access application JWT with the pinned issuer, audience, expiration and owner email; it builds a fresh header set and injects the service secret over the origin binding.
4. Test the root, health endpoint, `/v1/investigations`, and a map range request without credentials and with forged headers. Expect an Access sign-in response or denial. After owner sign-in, check the WebGL map with `/?map=vector`, a known address, and a saved view. Verify the origin has neither workers.dev nor preview URLs and that both R2 domain settings remain private.
5. For emergency isolation disable the gateway's workers.dev endpoint first. Retain the Access application until all exposure has been removed. Keep the candidate and local state for recovery. Replacing the gateway with a new stage requires a separately reviewed handoff; never adopt the existing name implicitly.

## Required before automated apply

- Use a reviewed revision of `main`, a dedicated staging account, an existing private runner and an approved service-binding gateway design. Confirm the account and billing allowance, available D1 space and the two reserved rate limit namespace IDs in `alchemy.run.ts`. Stop if any prerequisite is missing. Never use adoption, force, preview or production flags.
- Keep the runner isolated from PRs and unrelated workflows. Restrict its runner group to these workflows on protected `main`. Use a private repository, protected `private-staging` environment, required reviewers, no self-approval, one runner labelled `yurr-private`, an encrypted persistent disk and a clean Alchemy profile. No Cloudflare credentials in runner defaults, source acquisition, build steps, caches or artifacts. Protect logs and local state as sensitive. Back up `/var/lib/yurr-staging/alchemy` after every apply; do not recreate lost state by adopting remote resources.
- Pre-create private `sources`, `releases`, `alchemy` directories under `/var/lib/yurr-staging` with mode 0700. Budget at least 24 GiB RAM and 40 GiB available disk for a full build and retained rollback material. Recheck free space and prune obsolete local candidates under review before enabling recurring runs.
- Set environment secrets `CLOUDFLARE_API_TOKEN` (only the staging account, Workers scripts, D1, R2 storage and object access required by Alchemy), `CLOUDFLARE_ACCOUNT_ID` and `STAGING_KEY_SHA256`. Pin the expected account separately with the `STAGING_ACCOUNT_ID` environment variable. Use the lowercase SHA-256 of the ASCII lowercase hex encoding of a fresh random 32-byte gateway key, without a newline. Keep the original key only in the private gateway's secret store. No extra Basin or S3 credentials are used.

## Prepare and review a refresh

The optional MapLibre preview requires Tippecanoe 2.79.0 on the runner and `ENABLE_VECTOR_MAP=true` in addition to the refresh gate. For a manual build export `NYC_VECTOR_DIR` to a private release directory, run `pnpm build:vector-map` after the full basemap build, and keep that variable set during preparation. Check the digest in `nyc/vector.json`, R2 map parts, and authenticated HTTP 206 responses. The gateway must forward the Range header. Vector requests share the asset rate limit and the private no-store policy.

The `private-refresh.yml` job is gated by `ENABLE_PRIVATE_REFRESH=true`. It runs manually or Mondays at 07:21 UTC. Install `uv` on the runner. Each run downloads into a new private directory, rebuilds the full basemap, prepares a candidate and verifies local restore. `complete.json` is written only after all download steps succeed. Failed downloads and failed validations leave the previous release untouched. The workflow stores the source directory path alongside the release. Review disk usage and remove failed candidates under the retention policy.

The job refreshes source corrections and inventories within the reviewed study windows. It does not advance the date picker, the NYPD split or the pinned Geofabrik version automatically. Update the dated OSM URL and digest together before expiration. Check source receipts, retrieval dates, coverage windows and licensing before approving a release. Reject stale data even if a replay succeeds.

Use subdirectories `inspections`, `addresses`, `hpd`, `311`, `properties`, `places` and `streets` containing the inputs consumed by the corresponding importers in `scripts/staging-prepare.ts`. Include all seven neighborhood layers. Use a clean checkout. Local equivalent:

```sh
umask 077
pnpm check
pnpm build:basemap
STAGING_SOURCES=/var/lib/yurr-staging/sources node --max-old-space-size=16384 scripts/staging-prepare.ts
node scripts/staging-verify.ts
```

The preparer refuses to reuse `.alchemy/private-candidate`. Move a previous candidate to protected storage first. The runtime listens only on loopback and denies HTTP. Preparation checks tile indexes, gzip payloads and source importer invariants, then exports persisted Miniflare D1 application tables in bounded SQL statements. R2 snapshots are split into 64 MiB content-addressed chunks. To recover an extract, concatenate its manifest `chunks` in order and verify `sha256`. Treat original keys as metadata; never write untrusted keys directly to the filesystem. The application reads indexed data from D1. The ODbL amenities download also uses the original private R2 key `neighborhood/<snapshot>/amenities.ndjson`. Reconciliation checks the current D1 snapshot and digest before writing this copy (maximum 64 MiB). Verify the gated `/v1/amenities/<snapshot>.ndjson` response against that digest.

The verifier reassembles every source digest, restores the SQL into a fresh local SQLite database and checks counts and integrity. The workflow retains `candidate`, `dist` and `revision` on the private volume. Review the counts, release manifests in the local SQLite database, basemap `nyc/build.json`, commit and digest. Compare changes with the last known-good release. Confirm estimated D1 size with headroom for indexes, and approve at most one candidate alongside the active release. The preparer caps local D1 and generated SQL at 8 GB each, archive data at 12 GB and chunks at 450. These limits cannot guarantee a bill or successful remote import.

## Plan, apply and verify

`private-staging.yml` requires `ENABLE_PRIVATE_STAGING=true`, manual dispatch on the matching `main` revision and environment approval. Supply the complete digest. Run first with `apply=false`; review the plan for isolated resources, no deletes and no unrelated changes. Keep the switch off until the application and private access path have separate sign-off. For an approved apply, rerun with the same digest and `apply=true`.

Alchemy applies migrations and ordered D1 SQL imports. Its `ReconcileStaging` action verifies D1 counts and checks R2 managed and custom domains before any object upload. It reads back and hashes each uploaded chunk, then writes the manifest last. An interrupted import can leave isolated resources. Inspect state, restore the same candidate and rerun the same stage. Changed input requires a new release. Alchemy caches successful action outputs; an unchanged plan alone cannot prove continued data integrity.

Both workers.dev and preview URLs are disabled. Confirm in Cloudflare that there are no routes, domains, preview links or public R2 access. The `scripts/staging-worker.mjs` wrapper authenticates every request before dispatching `/health` and `/v1/*` to the API and other paths to `ASSETS`. No shared application edits are required. A separately authorized private gateway must authenticate individual users, reject unauthorized requests, strip client-supplied `X-Yurr-Staging-Key`, inject its own key over a service binding, preserve request length, and disable caching. Never distribute the service key to browsers. Until that gateway exists, leave the candidate disconnected.

Before switching any private traffic, test an unauthenticated request, unauthorized identity, expired session and forged header against both HTML and API routes. Verify an authorized session can load the map, fetch tiles and health, search an address and reproduce known source-backed investigations. Require 403 on a direct binding call without the gateway key. Stop on any unexpected access or discrepancy.

## Monitoring and rollback

Review failed refresh jobs, source age, D1 size/rows read and written, R2 operations/storage, Worker request counts, CPU and exceptions daily during a pilot. Investigate any 5xx, unexpected 403 or sustained 429. Logs sample structured status and route category at 10%; invocation logs and traces are disabled to minimize location and credential collection. Do not log request bodies, addresses, headers or full URLs. Rate limit bindings share a per-location budget of 120 API and 1,200 asset requests per minute; they are approximate. The wrapper rejects POSTs over 64 KiB or lacking a length, and CPU is capped at 200 ms per invocation. Review account billing notifications before each apply.

On failure, leave the previous binding in place. If already connected, the authorized gateway owner should disconnect the candidate or restore the previous verified service binding, then repeat the access and data checks. This rolls back code, data and map assets together. For suspected credential exposure, disconnect and rotate the gateway key and verifier before reconnecting. Retain the previous candidate and state until sign-off. Separately approve cleanup of the exact unused stage, including its private R2 contents; never destroy a shared stack or the only known-good copy. Neither workflow switches traffic or destroys resources.
