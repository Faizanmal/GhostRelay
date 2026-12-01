# Implementation Plan: TwinForge

Revision 2026-11-15 (ADR 0024). Status reflects the code in the repository; evidence in `docs/test-reports/`.

- [x] TF-01 [M] Kind catalog, entity schema, twin.* event definitions, projector (`tw_*`). _Requirements: R1_
- [x] TF-02 [M] Reading schema, ingest with limits and dedup, telemetry store port (memory, Dexie). _Requirements: R2_
- [x] TF-03 [M] Deterministic simulator and the five scenarios. needs TF-02. _Requirements: R3.1, R3.2_
- [x] TF-04 [M] Rule engine: threshold + hysteresis, EWMA, CUSUM, staleness, alert keys. needs TF-02. _Requirements: R4.1–R4.4_
- [x] TF-05 [M] State derivation incl. assertions and impact overlay. needs TF-04, TF-06. _Requirements: R4.5, R4.6_
- [x] TF-06 [M] ‖ Impact analysis with paths, backups, SPOF, reference BFS property. needs TF-01. _Requirements: R5_
- [x] TF-07 [M] Engine: ingest → store → rules → ledger, trigger proposals, dedup. needs TF-04. _Requirements: R4.4, R6.1_
- [x] TF-08 [M] History reconstruction + property against the live projection. needs TF-07. _Requirements: R7.5_
- [x] TF-09 [M] Editor commands with validation; demo warehouse seed. needs TF-01. _Requirements: R1, R8_
- [x] TF-10 [M] MQTT publisher/subscriber, `twin-sim` and `twin-broker` CLIs, integration test through a real broker. needs TF-03. _Requirements: R3.3_
- [x] TF-11 [M] Asset pipeline (`packages/twin-assets`), GLB manifest, license register. _Requirements: R9_
- [x] TF-12 [M] Web twin: R3F scene, selection, inspector, overlays, heatmap, dependency lines, charts. needs TF-07, TF-11. _Requirements: R7.1–R7.4_ (e2e 2026-11-18; fixed GLB dequantization regression)
- [x] TF-13 [M] Timeline / historical mode, 2D fallback and entity table. needs TF-08, TF-12. _Requirements: R7.5, R7.6_ (e2e incl. `?nowebgl`; fixed 3D→2D `removeChild` error)
- [x] TF-14 [M] Editor UI (gizmo, drag, relationships). needs TF-09, TF-12. _Requirements: R8_ (2D drag and relationship add covered by e2e; 3D gizmo drag not exercised by a test)
- [x] TF-15 [M] Trigger approval UI and keyed outbox to FieldOps work orders. needs TF-07. _Requirements: R6_ (e2e: one work order after approval, still one after reload)
- [x] TF-16 [M] E2E journey, offline mode, rendering performance probe; reports. needs TF-12..TF-15. _Requirements: R10, R11_ (`docs/test-reports/2026-11-18-twinforge-e2e.txt`, `2026-11-19-twinforge-perf.json`; run with `pnpm --filter @ghostrelay/web e2e:twin` after `pnpm build`)
- [x] TF-17 [S] Docs: ADR 0024, events catalog, API doc, capability matrix, blockers, design review, evidence. _Requirements: all_
- [ ] TF-18 [C] Deferred items of R12.
