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
