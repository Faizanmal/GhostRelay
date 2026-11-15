# Implementation Plan: Ghost Kernel

- [ ] K-01 [M] SQLite adapter (better-sqlite3 13.x), migrations runner, checksum guard (after S-01). needs F-05. _Requirements: R1_
- [ ] K-02 [M] Storage port test suite (shared contract tests for sqlite and memory adapters). needs K-01. _Requirements: R1_
- [ ] K-03 [M] Lifecycle + connectivity state machines, `/status`, startup recovery. needs TV-05, K-01. _Requirements: R2_
- [ ] K-04 [M] Command bus (schema validation, authz, idempotency keys). needs TV-07, K-01. _Requirements: R3_
- [ ] K-05 [M] Projector runtime: fold, checkpoints, rewind, state hash, rebuild CLI. needs TV-06, K-01. _Requirements: R4_
- [ ] K-06 [M] Identity projections (principals/devices/roles/grants) as first projector. needs K-05, TV-08. _Requirements: R4_
- [ ] K-07 [M] Effect outbox + intent deriver + executor pool, approval hold. needs K-05, TV-09. _Requirements: R5_
- [ ] K-08 [M] Document service (Automerge adapter, envelope verification gate, snapshots, checkpoints). Spike S-02 first. needs TV-11, K-05. _Requirements: R6_
- [ ] K-09 [M] ‖ Blob service. needs K-01. _Requirements: R6_
- [ ] K-10 [M] Module host and brokered services, table-ownership enforcement. needs K-05. _Requirements: R7_
- [ ] K-11 [M] Fastify app, session auth, rate limits, problem details, OpenAPI contract test. needs K-04. _Requirements: R8_
- [ ] K-12 [M] ‖ Authority-field schema linter for Automerge types. needs K-08. _Requirements: R6_
- [ ] K-13 [S] ‖ Scheduler (HLC-aware timers with `T_ref` condition). needs K-05. _Requirements: R2_
- [ ] K-14 [M] ‖ Observability signals + redaction tests. needs K-03. _Requirements: R9_
- [ ] K-15 [M] Crash-injection suite across storage boundaries (P-SYS-2, AC-LED-7). needs K-04, SIM-07. _Requirements: R1_
- [ ] K-16 [M] Perf baselines: fold throughput, rebuild time, API latency, with hardware record. needs K-05. _Requirements: R4_

## Browser runtime (ADR 0021, R10), implemented 2026-11-14 in `packages/kernel`

These tasks implement the browser-first kernel. Their scope overlaps K-02, K-04, K-05, K-06, K-08, K-15 and K-16 and parts of TV-02, TV-04, TV-05, TV-06 and TV-07, re-planned for an async IndexedDB port (ADR 0021). The Node/SQLite tasks above remain open.

- [x] KB-01 Envelope v1, canonical serialization, id/signature/digest, strict header schema, known-answer and tamper property tests. _R10.2_
- [x] KB-02 Event registry with versioned Zod payload schemas and pure upcasters (event migrations). _R10.3_
- [x] KB-03 Ingestion pipeline: chain, deps, Lamport check, pending buffer, quarantine, equivocation, idempotency. _R10.3, R10.4_
- [x] KB-04 Causal authorization from ledger authority events (vector clocks), deny-overrides suspicion. _R10.3_
- [x] KB-05 Projection engine: snapshots, rewinds, rolling prefix digest, read-model diffs, state hash. _R10.4_
- [x] KB-06 Aggregates: operational workspace, assets, tasks, inspections, incidents with the no-LWW conflict policy. _R10.5_
- [x] KB-07 Persistence port, MemoryPersistence, DexiePersistence (atomic batches, explicit store ownership, indexes). _R10.1_
- [x] KB-08 Recovery: reservations (key-use guard), commit-failure rollback, integrity check on open, snapshot and read-model drift repair. _R10.6_
- [x] KB-09 Automerge document service behind signed envelopes (spike S-02 done). _R10.7_
- [x] KB-10 Property tests: duplicates, out-of-order delivery, concurrent updates, partitions, revocation during partitions, tampering, deterministic replay, convergence. _R10.4, R10.5_
- [x] KB-11 Benchmarks in Node (memory, fake-indexeddb) and Chromium (real IndexedDB), with hardware record. _R10.8_
- [ ] KB-12 Sync transport (RelayNet) using `frontier()` / `missingFor()`; hub bridge for authority events (design review C-19).
- [ ] KB-13 Command Center integration (web worker host, WebCrypto device key from ADR 0020 as the kernel signer).
- [ ] KB-14 Payload shredding (`payload_state`), `evidence.review.resolved`, Merkle checkpoints (TV-12).
- [ ] KB-15 Paging event headers out of memory for ledgers larger than the measured range.
