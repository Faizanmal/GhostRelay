# Design: FieldOps

## Packages and apps
`packages/fieldops` (domain: commands, event schemas, projectors, API routes), `apps/field-pwa` (React + Vite PWA, light node).

## Task state machine
```mermaid
stateDiagram-v2
  [*] --> open: task.created
  open --> assigned: task.assigned
  assigned --> in_progress: status.changed
  in_progress --> blocked: status.changed
  blocked --> in_progress: status.changed
  in_progress --> done: status.changed
  done --> verified: task.verified (T2, attest, verifier != assignee)
  open --> cancelled
  assigned --> cancelled
  in_progress --> cancelled
  verified --> [*]
  cancelled --> [*]
```
Projector validates transitions at its linearization position. Invalid ones are retained as `rejected_transition` rows for audit UI.

## Data
Tables `p_tasks`, `p_incidents` (see `docs/architecture/05` §4) plus `p_fo_reports`, `p_fo_stock`, `p_fo_task_history`. Docs: `task:<id>:body`, `incident:<id>:notes`.

## PWA light node
Shared core compiled for the browser: noble crypto, Automerge WASM, IndexedDB storage adapter implementing the `Storage` port subset required for light nodes. Key custody per ADR 0017. Service worker caches app shell. Sync through WSS to a hub or by bundle import/export (file picker).

## Conflict UX
A conflict badge opens a panel listing concurrent facts (who, when by HLC, from which device) and offering a resolving command (`task.assigned` again) which supersedes by linearization.

## Visual design
Dark theme, high contrast, ghost/Halloween motif in iconography. Large touch targets, offline banner, per-item sync glyphs. Final design assets produced in `command-center` spec design system and reused.

## Testing
Unit (state machine), PBT (conflict totality P-CONV-5, delta commutativity), integration (API + ledger), Playwright journeys (G3-1), axe checks, viewport tests.

## Status labels
Tasks/incidents/reports `REAL` only after E2E passes. Photo capture via browser `<input capture>` (no camera API claims beyond what is tested).

## Dependencies
needs K-10, K-08, RN-05. Light-node key custody needs S-03.
