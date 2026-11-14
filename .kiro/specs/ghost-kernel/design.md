# Design: Ghost Kernel

## Layout
`packages/kernel`: `storage/` (better-sqlite3 adapter, migrations, crash-injection wrapper), `lifecycle/`, `commands/`, `projector/`, `outbox/`, `scheduler/`, `docs/`, `blobs/`, `modules/`, `services/`. `apps/node`: Fastify composition root (no domain logic). `apps/cli`: `ghost` commands.

## Projector runtime
```mermaid
sequenceDiagram
  participant L as Ledger insert (txn)
  participant P as Projector runtime
  participant C as Checkpoints
  participant R as Read models
  L->>P: newly VALID events (ids)
  P->>P: position = lin index of earliest new event
  alt position after last applied
    P->>R: fold new events incrementally
  else late event
    P->>C: load latest checkpoint <= position
    P->>R: restore, refold suffix (no effects)
  end
  P->>C: write checkpoint every N events
```
Projectors implement `interface Projector<S> { name; version; initial(): S; apply(s: S, e: LedgerEvent): S; hash(s: S): Uint8Array }` and persist via module-owned tables in the same transaction.

## Effect pipeline
Effect intents are derived by a separate **intent deriver** that runs only on live ingestion (not rewind/replay). It consults `effect_outbox` by key to ensure idempotence if an event is seen again.

## Services (brokered)
`DocService`, `BlobService`, `ApprovalService`, `ScheduleService`, `TelemetryService`, `InferenceService` (port), `QueryService`. Modules receive narrowed facades based on declared capability.

## Local API composition
Routes defined as Zod-typed handlers in each module package, mounted by `apps/node`. OpenAPI is generated from route schemas, compared with the design contract in CI.

## Failure modes
Storage errors map to `Degraded` or fail-stop (corruption). Projector exceptions: node marks projector `failed`, stops folding, continues serving other projectors, surfaces to Command Center. It never skips an event silently.

## Testing
Unit (projectors, outbox claim), PBT (P-CONV-3, P-REPL-*, P-IDEM-4/5), crash injection (storage), integration (API ↔ ledger ↔ projections), sim (with relaynet), perf (append, fold, rebuild), contract (OpenAPI).

## Status labels
Each dependency (storage, projectors, outbox, API) reports its label via `/status`.

## Dependencies
needs TV-05 interfaces. Blocks all domain modules.
