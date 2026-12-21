# 0001 — Use one versioned data plane

**Status:** Accepted

## Context

The explorer and agent can disagree if they resolve addresses, filter events, or calculate metrics independently. Even identical logic can return different answers when a dataset updates mid-investigation.

## Decision

All consumers use one typed query contract and canonical execution path. Pin the source manifest and semantic version for an investigation. Serve summaries, features, evidence, and records as projections of the same logical result. Make refresh explicit. Include the authorization scope in result access checks.

## Consequences

The data plane must support stable identities, provenance, coverage warnings, and version-aware caching. A change to an interpretation requires a new semantic version and regression coverage. Consumer agreement is necessary; independently verified fixtures catch errors shared by all consumers.
