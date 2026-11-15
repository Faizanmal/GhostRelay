# Requirements: FieldOps

## Introduction
FieldOps is the daily operational management application of GhostRelay: assets and equipment passports, work orders, tasks, inspections with dynamic checklists, incidents, shift handovers, evidence files, comments and verified activity histories, teams, assignments and an operational calendar. Every operation is a signed Ghost Kernel event, syncs over RelayNet and is verifiable with TrustVault. All essential workflows work without internet after the device was admitted to the workspace.

Revised 2026-11-14 (scope extended from tasks/incidents/reports/stock to the full daily-use application; ADR 0023). Architecture: `docs/architecture/02` §4–5, ADR 0021 (kernel), ADR 0022 (RelayNet), ADR 0023 (FieldOps). Events: `docs/api/events-catalog.md` section "FieldOps v1". Contracts: `docs/api/fieldops.md`.

Roles: OPERATORS = owner, admin, operator. FIELD = OPERATORS + field. Viewers and auditors read only.

## Requirements

### R1 Assets and equipment passports
1. WHEN an operator registers an asset, THE system SHALL append `asset.registered` and show the asset immediately from local state.
2. THE asset passport (serial, manufacturer, model, installed-on date, warranty-until date, location, notes, criticality) SHALL be updated per field with `asset.passport.updated`; concurrent different values of one field SHALL all be kept and shown as a conflict until a write that sees them resolves it (no last-write-wins).
3. THE system SHALL provide search over asset id, name, kind and passport fields, filterable by site, status and kind.
4. THE system SHALL render a QR label per asset encoding `GRASSET1|<workspace>|<assetId>`, and SHALL open the asset when such a code is scanned or decoded from an image; codes of another workspace SHALL be refused with a message.

### R2 Work orders
1. WHEN an operator creates a work order, THE system SHALL append `workorder.created` with title, description, priority, optional asset, site, optional due day, approval requirement and optional origin (incident or inspection).
2. THE status SHALL follow `open → in_progress | on_hold | cancelled`, `in_progress → on_hold | completed | cancelled`, `on_hold → in_progress | cancelled`, `completed → in_progress | closed (only without approval requirement)`, `approved → closed`. A transition whose declared `from` differs from the projected status, or that is not allowed, SHALL be recorded as rejected and SHALL NOT change the status.
3. Assignment (person and/or team), priority and due day SHALL be multi-value registers. WHILE priorities conflict THE work order SHALL be treated as the highest; WHILE due days conflict, as the earliest; WHILE assignments conflict THE assignee SHALL be shown as unresolved with every candidate.
4. WHEN a work order that requires approval is completed, an operator SHALL approve or reject it with `workorder.approval.decided`. THE approver SHALL differ from the actor who completed it and from the assignee (separation of duties), enforced in the command layer and in the projection.
5. IF an approval and a rejection are concurrent, THEN the rejection SHALL prevail (deny-overrides) and the conflict SHALL be flagged.
6. THE system SHALL filter work orders by status, priority, assignee, team, site and asset.

### R3 Tasks
1. Tasks SHALL use the kernel task events; `task.created` v3 adds an optional work order and due day (v2 payloads upcast with nulls).
2. A work order SHALL show its tasks and progress; the command layer SHALL refuse to complete a work order while any of its tasks is not done, verified or cancelled.

### R4 Inspections and dynamic checklists
1. Operators SHALL define versioned inspection templates (`inspection.template.defined`) with items of kind check, number (optional min/max), text or choice (options), each optionally required, and an optional recurrence in days for an asset kind.
2. WHEN an inspection is scheduled from a template, THE checklist SHALL be the template version in effect in the scheduler's causal past, copied into the inspection.
3. Answers (`inspection.item.answered`) SHALL be validated against the item kind; invalid answers SHALL be rejected in the projection. Concurrent different answers to one item SHALL be kept as a conflict.
4. THE command layer SHALL refuse to close an inspection while a required item is unanswered or conflicting; a close that arrives concurrently with missing answers SHALL be flagged `closedIncomplete`.
5. THE system SHALL compute recurring inspections locally: for every template with a recurrence and asset kind, and every active asset of that kind, the next due day is the last closed inspection's due day (or close day) plus the interval; due and overdue items SHALL be listed and schedulable with one action.
6. Findings and results SHALL use the kernel inspection events (result conflicts block close-out).

### R5 Incidents
1. Incidents SHALL use the kernel incident events (severity conflicts resolve to the most severe).
2. THE incident view SHALL list linked work orders (origin) and allow creating a work order from it.

### R6 Shift handovers
1. A field user SHALL submit a handover (`shift.handover.submitted`) with shift day, shift (day/evening/night), site, optional receiving team, summary and open items (work orders, tasks, incidents, inspections).
2. Another person SHALL acknowledge it (`shift.handover.acknowledged`); acknowledgement by the author SHALL be rejected.

### R7 Evidence, comments and activity
1. Evidence capture SHALL store the file locally in a content-addressed store first, then append `evidence.attached` with SHA-256, size, MIME type, name, note and target; works offline.
2. Files SHALL sync after their events, over any live RelayNet session (deferred attachment sync). THE UI SHALL show per file: stored locally / waiting for file / shared with N peers, and SHALL state that bundles and QR transfers do not carry files.
3. Files SHALL be integrity-checked against the signed hash when displayed.
4. Comments (`comment.added`) SHALL attach to any FieldOps target.
5. Each record SHALL show an activity history assembled from the ledger, where every event's signature and digest is re-verified by TrustVault, including rejected transitions.
6. THE system SHALL export a signed TrustVault evidence pack per record that verifies offline.

### R8 Teams, assignment and calendar
1. Operators SHALL define teams and add or remove members; membership SHALL be an observed-remove set (a concurrent add survives a remove that did not see it).
2. "My work" SHALL list work orders and tasks assigned to the user or their teams, inspections due, and handovers awaiting their acknowledgement.
3. THE calendar SHALL show work orders, tasks and inspections by due day, projected recurring inspections and handovers by shift day, per week or month.

### R9 Offline operation and sync visibility
1. Every operation in R1–R8 SHALL work with no network after the device was admitted (local signing, local projection, IndexedDB persistence).
2. THE UI SHALL show the number of local changes not yet acknowledged by any peer, mark each unsynced record, show conflicts with their candidates, and list the limitations of offline operation.
3. Unauthorized operations SHALL be refused locally (AuthzError) and, if forged by a peer, quarantined by every replica.

### R10 Deferred (not in this revision)
1. Collaborative rich-text bodies (Automerge) for work order descriptions (FO-03): UNIMPLEMENTED; descriptions are signed text fields.
2. Inventory deltas (stock): UNIMPLEMENTED.
3. Assignment-scoped authorization in the ledger (field users limited to their own work orders): enforced in the command layer only.
4. Human-device attestation for approvals (T2): approvals are signed by the approver's device; separate attestation is UNIMPLEMENTED (TrustVault).
