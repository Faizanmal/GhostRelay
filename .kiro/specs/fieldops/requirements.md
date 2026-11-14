# Requirements: FieldOps

## Introduction
Everyday field operations usable offline: tasks, checklists, incident log, structured reports with attachments, inventory deltas. Light-node PWA and full-node views. Architecture: `docs/architecture/02` §4–5, ADR 0002, 0017; events: `task.*`, `incident.*`, `report.*`, `stock.*`.

## Requirements

### R1 Tasks
**User story:** As a field worker, I want to create and update tasks with no connectivity so work isn't blocked.
1. WHEN a user creates a task, THE system SHALL append `task.created`, create the body document, and show the task immediately from local state.
2. THE task status SHALL be a state machine `open → assigned → in_progress ⇄ blocked → done → verified | cancelled`, and invalid transitions SHALL be recorded as `rejected_transition` in the read model without altering status.
3. WHEN two devices assign the same task concurrently, THE read model SHALL show the winner per linearization and SHALL set `conflict = 1`, and the UI SHALL show both assignments in history (P-CONV-5).
4. Task verification (`task.verified`) SHALL require a T2 capability and attestation, and SHALL be by a principal different from the assignee.

### R2 Documents
1. Task description, notes and checklist item text SHALL live in an Automerge document and SHALL merge concurrent edits.
2. Task status, assignee and completion facts SHALL never be stored in Automerge (AC-FO-3).

### R3 Incidents
1. WHEN an incident is declared, THE system SHALL append `incident.declared`, create a notes doc and a timeline projection that merges ledger events (declared, state changes, linked tasks, alerts, approvals) in linearized order with `SIMULATED` marking where relevant.
2. THE system SHALL allow linking tasks, twin entities and workflow instances to incidents.

### R4 Reports and attachments
1. WHEN a user submits a report with photos or files, THE system SHALL store attachments as content-addressed blobs and reference them from `report.submitted`.
2. Attachments SHALL be integrity-verified at read time.

### R5 Inventory deltas
1. Inventory SHALL be modeled as signed integer deltas and SHALL allow negative totals with a visible flag (never set-to-value).

### R6 Offline UX
1. THE UI SHALL show sync state per item (local-only, synced to N peers), connectivity, pending and suspect counts.
2. THE PWA SHALL work on phone-size viewports, be installable, and function with service-worker cached assets when the host is unreachable.
3. THE UI SHALL meet WCAG 2.2 AA checks achievable by automation and support keyboard-only operation (AC-UX-1/4).

### R7 Authorization and privacy
1. FieldOps SHALL only display and edit entities in the user's scope (site/zone) per capability. Payloads outside scope SHALL be absent on light nodes.
