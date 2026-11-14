# Implementation Plan: Edge Runtime

- [ ] ER-01 [M] Spike S-09: verify engine API behavior (chat, streaming, embeddings) on dev machine, record notes. _Requirements: R1_
- [ ] ER-02 [M] Fake inference server (labeled) + recorded fixtures. needs ER-01. _Requirements: R7_
- [ ] ER-03 [M] Typed client implementing `Inference` port with streaming, timeouts, cancellation. needs ER-01. _Requirements: R1_
- [ ] ER-04 [M] Scheduler (priorities, deadlines, concurrency). needs ER-03. _Requirements: R4_
- [ ] ER-05 [M] Supervisor: health, restart/backoff, Degraded transition, external-engine mode. needs ER-03, K-03. _Requirements: R2_
- [ ] ER-06 [M] Model registry events, SHA-256 verification, quarantine path. needs K-09, TV-09. _Requirements: R3_
- [ ] ER-07 [S] Capability probe and hardware profile advertisement. needs K-03. _Requirements: R5_
- [ ] ER-08 [S] Non-loopback endpoint policy (T2, ledger-recorded) tests. needs ER-03, TV-09. _Requirements: R1_
- [ ] ER-09 [S] Real-engine smoke and benchmark scripts saved via `record-report`. needs ER-03. _Requirements: R6_
