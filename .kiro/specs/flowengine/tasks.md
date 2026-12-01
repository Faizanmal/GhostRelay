# Implementation Plan: FlowEngine

Revision 2026-11-15 (ADR 0025). Evidence in `docs/test-reports/`.

- [x] FE-01 [M] Expression evaluator with budget, templates, variable references (S-05 decided in ADR 0025). _Requirements: R3.4_
- [x] FE-02 [M] Graph schema v1, node catalog, validator (cycles, reachability, ports, approval dominance, allowlist, budgets), IR compiler with hash. _Requirements: R1, R2_
- [x] FE-03 [M] Ledger events and projector with owner/epoch fencing, terminal absorption, deny-overrides on approvals. _Requirements: R5.2, R5.3, R7_
- [x] FE-04 [M] Pure interpreter `plan`. _Requirements: R3, R5_
- [x] FE-05 [M] Connectors: local actions port, notification, HTTP, AI, simulated. _Requirements: R3.3, R6, R12_
- [x] FE-06 [M] Runtime: triggers (manual, event, threshold, schedule), pump, retries with backoff, deferral and resume, dead letters, in-flight guard, resumability. _Requirements: R4, R5_
- [x] FE-07 [M] Commands: publish, enable, start, approve, resolve dead letter, cancel, takeover. _Requirements: R1.3, R7, R5.5_
- [x] FE-08 [M] Test runs and templates incl. equipment anomaly. _Requirements: R9, R10_
- [x] FE-09 [M] Unit, property and integration tests; raw reports. _Requirements: R13_
- [x] FE-10 [M] React Flow editor, validation overlay, publish, version history, execution visualization, step inspector, dead-letter and approval panels, connectivity panel. _Requirements: R2.3, R8, R11_ (Playwright `apps/web/e2e/flows.spec.ts`, 2026-11-18: anomaly journey from a SIMULATED twin alert through offline local steps, approval, durable cloud queue, single AI call on reconnect and restart without duplicates; editor validation incl. approval dominance after a handle-drag connect. Dead-letter panel is covered by engine tests only)
- [x] FE-13 [S] Schedule trigger tests: once per slot, publisher only, no backfill after a stopped period (fast-check property). _Requirements: R3.1_
- [x] FE-11 [S] Docs: ADR 0025, events catalog, capability matrix, design review, evidence. _Requirements: all_
- [ ] FE-12 [C] Deferred items of R14.
