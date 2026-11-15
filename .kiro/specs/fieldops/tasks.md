# Implementation Plan: FieldOps

Revised 2026-11-14 for the full daily-use scope (ADR 0023). Earlier items FO-03 (Automerge bodies), FO-05 (reports) and stock deltas are superseded or deferred as noted.

- [ ] FO-01 [M] Event definitions and `fieldOpsRegistry` (assets/passports, work orders, templates, inspection answers, handovers, comments, evidence, teams; task.created v3, inspection.scheduled v2 with upcasters). needs K-10. _Requirements: R1–R8_
- [ ] FO-02 [M] `fieldops` projector with MVR, state machine, SoD, deny-overrides approvals, OR-set teams; property tests for convergence. needs FO-01, K-05. _Requirements: R1–R8_
- [ ] FO-03 [M] Collaborative rich-text bodies via DocService. DEFERRED (R10.1). needs K-08, K-12.
- [ ] FO-04 [M] Command API (Zod) with preconditions, queries, API documentation. needs FO-02. _Requirements: R1–R9_
- [ ] FO-05 [S] Evidence capture with deferred file sync (EvidenceStore port; RelayNet blob sync RN-08). needs FO-01, RN-08. _Requirements: R7_
- [ ] FO-06 [M] Browser runtime: FieldOps registry/projectors in the field runtime, IndexedDB blob store. needs RN-05. _Requirements: R9_
- [ ] FO-07 [M] Responsive UI: dashboard/my work, assets with QR, work orders, tasks, inspections, incidents, handovers, calendar, teams; detail panels with comments, evidence, verified history; sync and limitation notices. needs FO-04, FO-06. _Requirements: R1–R9_
- [ ] FO-08 [M] Integration workflow test across three replicas (offline reconciliation, files, TrustVault). needs FO-04, FO-05. _Requirements: R1–R9_
- [ ] FO-09 [M] Playwright journey: QR identification, offline work with evidence, reconnection, convergence, approval. needs FO-07, RN-09. _Requirements: R1, R2, R4, R7, R9_
- [ ] FO-10 [S] Accessibility (axe) and phone-viewport tests. needs FO-07. _Requirements: R9_
- [ ] FO-11 [S] Bundle import/export UI. Done in RelayNet transports tab (RN-10).
- [ ] FO-12 [S] Docs: ADR 0023, `docs/api/fieldops.md`, events catalog, capability matrix, design review. needs FO-08.

## Implementation status (2026-11-14, ADR 0023, `packages/fieldops`, `apps/web/src/components/fieldops`)

- [x] FO-01 Event definitions and `fieldOpsRegistry` (16 FieldOps types, task.created v3, inspection.scheduled v2, upcast tests).
- [x] FO-02 `fieldops` projector. Convergence property: 4 replicas, random operations and delivery orders, 25 runs per execution, with separation-of-duties and OR-set invariants.
- [ ] FO-03 Deferred (R10.1).
- [x] FO-04 Command API with typed errors and preconditions; queries; `docs/api/fieldops.md`. There is no HTTP route: FieldOps data is local-first and the hub does not host it.
- [x] FO-05 Evidence capture and deferred file sync (RelayNet RN-08).
- [x] FO-06 Browser runtime uses the FieldOps registry and projectors, `DexieBlobStore` per workspace and `blobSync`. Existing IndexedDB ledgers upgrade in place (Dexie adds the new stores; projections rebuild).
- [x] FO-07 Responsive UI (Today, Assets, Work orders, Tasks, Inspections, Incidents, Handovers, Calendar, Teams; record panel with evidence, comments, verified history, pack export).
- [x] FO-08 `workflow.test.ts`: three replicas, offline reconciliation, files, TrustVault packs, restart from persistence.
- [x] FO-09 `apps/web/e2e/fieldops.spec.ts`.
- [ ] FO-10 Phone viewport check done (390 px, no horizontal scrolling in any section). The axe audit is not done.
- [x] FO-11 Bundles and QR in the Transports tab (RelayNet).
- [x] FO-12 ADR 0023, API doc, events catalog, capability matrix, design review C-29 to C-34.
