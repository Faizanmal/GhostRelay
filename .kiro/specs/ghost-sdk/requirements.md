# Requirements: Ghost SDK

## Introduction
Public, typed extension API for plug-ins (event types, projectors, tools, effect executors, UI panels) with declared, enforced permissions. Architecture: `docs/architecture/01` §5, threat T-E3.

## Requirements

### R1 Manifest and permissions
1. EACH plug-in SHALL ship a manifest declaring name, version, event types, capabilities, tools, effects (with risk tiers and idempotency), and tables.
2. Installation SHALL require an admin-signed `ext.plugin.installed` event referencing the manifest hash.
3. THE host SHALL reject any call outside declared capabilities and any read of non-owned tables (ST-SDK-1).

### R2 API surface
1. THE SDK SHALL export typed builders for event schemas, projectors (pure folds), tools, effect executors and API routes, with Zod-based validation.
2. THE SDK SHALL ship an example plug-in (`examples/hello-twin-sensor`) used in tests and docs.

### R3 Isolation
1. Plug-in code SHALL run in worker threads with a restricted facade (no direct fs/net/child_process access by default). Isolation strength SHALL be documented as `EXPERIMENTAL` (worker threads are not a security sandbox against hostile code).
2. IF a plug-in needs network or filesystem access, THEN THE manifest SHALL declare it and THE install SHALL require T2 approval.

### R4 Compatibility
1. THE SDK SHALL version its API (semver), and the host SHALL reject incompatible plug-ins with actionable messages.

### R5 Documentation
1. THE SDK SHALL have generated API docs (`docs/api/sdk.md`) and a tutorial verified by running the example from a clean checkout.
