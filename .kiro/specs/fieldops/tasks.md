# Implementation Plan: FieldOps

- [ ] FO-01 [M] Event schemas + commands for tasks/incidents/reports/stock. needs K-10. _Requirements: R1, R3, R4, R5_
- [ ] FO-02 [M] Projectors (tasks, incidents timeline, stock) with PBT for conflict totality and delta commutativity. needs FO-01, K-05. _Requirements: R1, R5_
- [ ] FO-03 [M] Task and incident body documents via DocService + authority-field lint. needs K-08, K-12. _Requirements: R2_
- [ ] FO-04 [M] API routes + OpenAPI parts + contract tests. needs FO-02, K-11. _Requirements: R1, R3_
- [ ] FO-05 [S] Reports with blob attachments. needs K-09, FO-01. _Requirements: R4_
- [ ] FO-06 [M] Browser light-node core: IndexedDB `Storage` subset, key custody (post S-03), Automerge WASM load. needs TV-10, K-02. _Requirements: R6_
- [ ] FO-07 [M] PWA shell, offline banner, sync state glyphs, service worker. needs FO-06. _Requirements: R6_
- [ ] FO-08 [M] Task/incident/report screens, conflict panel, scope-aware views. needs FO-07, FO-04. _Requirements: R1, R3, R6, R7_
- [ ] FO-09 [M] Playwright journeys: offline create + reconnect convergence (G3-1), approval of verification with attest. needs FO-08, RN-09. _Requirements: R1, R6_
- [ ] FO-10 [S] Accessibility (axe) and phone-viewport tests. needs FO-08. _Requirements: R6_
- [ ] FO-11 [S] Bundle import/export UI for sneakernet. needs RN-10, FO-07. _Requirements: R6_
