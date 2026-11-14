# Requirements: Ghost Kernel

## Introduction
Distributed local-first runtime: storage adapter, lifecycle, command bus, projector runtime (rewind, checkpoints), effect outbox, scheduler, module host, document service, blob service, local API host. Architecture: `docs/architecture/01` §2, `02`, `04`, `05`, ADR 0002, 0009, 0014.

## Requirements

### R1 Storage and durability
1. THE kernel SHALL access SQLite only through the `Storage` port with `BEGIN IMMEDIATE` transactions, `STRICT` tables, parameterized statements and forward-only checksummed migrations.
2. WHEN a command is acknowledged, THE event SHALL be durable (`synchronous=FULL`) (AC-LED-7).
3. IF migration checksums differ from recorded values, THEN THE node SHALL refuse to start with an actionable error.

### R2 Lifecycle
1. THE kernel SHALL implement the lifecycle and connectivity state machines in `docs/architecture/04` and expose them via `/status`.
2. WHEN storage headroom falls below the audit reserve, THE node SHALL enter `Degraded(storage)` and refuse non-audit writes with explicit errors.
3. WHEN startup recovery runs, THE kernel SHALL verify chain heads and the last K events and rebuild projections from the latest valid checkpoint.

### R3 Command bus
1. WHEN a command is submitted, THE bus SHALL validate it by schema, authorize it, build and append the events, and return event ids. Retried commands with the same idempotency key SHALL yield at most one event set (P-IDEM-5).
2. IF the principal lacks required capability or attestation, THEN THE bus SHALL return `AuthzError` without appending.

### R4 Projector runtime
1. THE runtime SHALL fold `lin(S)` deterministically into read models and compute a `state_hash` per projector (P-CONV-3, P-REPL-1).
2. WHEN a late event sorts before projected events, THE runtime SHALL rewind to the latest projection checkpoint not after the insertion point and re-fold, without creating effect intents or ledger writes (P-REPL-2).
3. THE runtime SHALL support snapshot equivalence (P-REPL-3) and point-in-time folds over causal cuts (P-REPL-4).
4. THE runtime SHALL expose `ghost rebuild` to drop and rebuild all projections and verify equal state hashes.

### R5 Effect outbox
1. WHEN a projector sees an effect-producing event for the first time, THE kernel SHALL insert exactly one outbox row keyed by `<eventId>:<index>` (P-IDEM-4).
2. THE executor SHALL claim rows via a transactional state change so that at most one invocation per key is in flight (P-WF-2).
3. IF an event is SUSPECT or non-VALID, THEN THE kernel SHALL not create or SHALL mark `skipped_suspect` effect rows (P-AUTHZ-2).
4. IF an effect requires approval, THEN THE kernel SHALL keep it `awaiting_approval` until a matching VALID approval exists at execution time (P-AUTHZ-4).

### R6 Documents and blobs
1. THE document service SHALL create docs via `doc.created`, accept changes only through signed envelopes, and emit `doc.checkpointed` on schedule (AC-FO-3 support).
2. THE schema linter SHALL reject Automerge document schemas containing authority-bearing field names (K-12).
3. THE blob service SHALL store content by SHA-256, verify on receipt and on read, and track references.

### R7 Module host
1. THE module host SHALL register modules with declared capabilities, event types and projectors, and SHALL reject modules reading other modules' tables.
2. THE host SHALL provide brokered cross-module services through typed interfaces only.

### R8 Local API
1. THE API SHALL bind to loopback by default, validate all inputs with Zod, apply rate limits, return RFC 9457 problems, and expose OpenAPI matching `docs/api/openapi.yaml` (contract test).
2. Sessions SHALL be opaque, short-lived, device-bound, and never accepted for T2/T3 without a command signature.

### R9 Observability
1. THE kernel SHALL emit the signals defined in `docs/architecture/11` §1 and redact secrets from logs (ST-LOG-1).
