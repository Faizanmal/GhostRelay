# Design: FieldOps

Decision record: ADR 0023. Revised 2026-11-14.

## Packages and apps
- `packages/fieldops` (`@ghostrelay/fieldops`): event definitions, the `fieldops` projector, the command API (Zod), queries, day arithmetic, asset QR payloads, evidence capture. Depends on `@ghostrelay/kernel/core` and `@ghostrelay/trustvault` only. It does not import RelayNet: file storage is an injected `EvidenceStore` port that RelayNet's blob stores satisfy structurally.
- `apps/web` `/field/[ws]`: the responsive UI (no separate PWA app; the earlier `apps/field-pwa` plan is superseded by the RelayNet field runtime).

```mermaid
flowchart LR
  UI[apps/web /field/ws] -->|execute cmd| API[fieldops commands]
  UI -->|queries| Q[fieldops queries]
  API -->|append signed events| K[Ghost Kernel]
  Q -->|rows, linearized| K
  Q -->|verifiedHistory, packs| TV[TrustVault]
  API -->|put file| ES[(EvidenceStore port)]
  UI -->|SyncNode + blobSync| RN[RelayNet]
  RN -->|events| K
  RN -->|files| ES
```

## Registry and projectors
`fieldOpsRegistry()` = kernel workspace, asset, task, inspection and incident events, with two replacements, plus the FieldOps events:
- `task.created` v3 adds `workOrderId|null`, `dueDay|null` (upcaster v2→v3 sets null; v1→v2 reused from the kernel).
- `inspection.scheduled` v2 adds `templateId|null`, `templateVersion|null`, `dueDay|null` (upcaster v1→v2 sets null).

Kernel projectors read only fields that exist in every version, so they keep working on upcast payloads. `fieldOpsProjectors()` = kernel projectors + one `fieldops` projector that owns every `fo_*` table (single owner, no cross-module writes).

| Table | Key | Content | Indexes |
| --- | --- | --- | --- |
| `fo_passports` | assetId | per-field MVR candidates, resolved values, conflicts | |
| `fo_workorders` | workOrderId | status machine, MVR assignment/priority/due, approvals, rejected log | status, priority, assignee, teamId, assetId, siteId |
| `fo_task_meta` | taskId | workOrderId, dueDay | workOrderId |
| `fo_templates` | templateId | versions with candidates, current version, conflict | assetKind |
| `fo_inspection_meta` | inspectionId | checklist snapshot, answers MVR, required check, local state copy | assetId, templateId |
| `fo_handovers` | handoverId | submission, acknowledgements, rejected | siteId, shiftDay |
| `fo_evidence` | evidenceId | file reference and target | target |
| `fo_comments` | commentId | text and target | target |
| `fo_teams` | teamId | name MVR, OR-set members | |

## Work order state machine
```mermaid
stateDiagram-v2
  [*] --> open: workorder.created
  open --> in_progress
  open --> on_hold
  in_progress --> on_hold
  on_hold --> in_progress
  in_progress --> completed
  completed --> in_progress: reopen
  completed --> approved: approval approve (approver != completer, != assignee)
  completed --> in_progress: approval reject
  approved --> in_progress: concurrent reject (deny-overrides)
  completed --> closed: only if no approval required
  approved --> closed
  open --> cancelled
  in_progress --> cancelled
  on_hold --> cancelled
  closed --> [*]
  cancelled --> [*]
```
Cancel and close need OPERATORS (`allow` rule in the registry). The projection validates `from` at its linearization position.

## Conflict rules (no last-write-wins for decisions)
- Passport fields, template versions, team names, inspection answers: MVR, conflict shown until resolved.
- Priority: highest while in conflict. Due day: earliest while in conflict. Assignment: unresolved (null) with candidates.
- Approval vs concurrent rejection: rejection prevails. Stale approvals and transitions are rejected and logged.
- Team members: observed-remove set.
- Template version defined twice concurrently with different content: that version is marked conflicting and not used; the latest non-conflicting version stays current until a new version is defined.

## Command API
`execute(ctx, command)` validates a Zod discriminated union on `op`, checks preconditions against the local projection (transitions, separation of duties, required answers, open tasks, template answer kinds) and appends one or more events. Errors are `FieldOpsError` (`ValidationError`, `PreconditionFailed`, `NotFound`, `SeparationOfDuties`) or the kernel's `AuthzError`. Full list in `docs/api/fieldops.md`.

## Queries
`searchAssets`, `assetPassport`, `listWorkOrders(filter)`, `workOrderDetail`, `inspectionDetail`, `dueInspections(today)`, `calendar(from, to, today)`, `myWork(actor, today)`, `handoversFor`, `activity(target)` (TrustVault-verified), `fieldOpsConflicts`, `unsyncedByTarget`, `evidenceStatus`.

## Dates
Day numbers are integers `YYYYMMDD` (signed data has no floats). Recurrence arithmetic goes through UTC dates. Wall clocks are advisory: they only provide "today" for due lists and the close day of inspections without a due day.

## Evidence files
`captureEvidence` hashes the bytes (SHA-256), stores them in the `EvidenceStore`, then appends `evidence.attached`. RelayNet `blobSync` requests files referenced by `evidence.attached` events over live sessions (chunked, verified, acknowledged; ADR 0022 amendment). Bundles and QR transfers carry events only.

## Testing
- Unit and property tests: state machine totality and convergence of work orders under random concurrent operations (fast-check, three replicas, random delivery orders), MVR conflict rules, OR-set members, day arithmetic round trips, QR payload round trip.
- Integration: complete workflow across three replicas on the loopback network (asset → passport → template → inspection with answers and findings → incident → work order → tasks → approval with SoD → handover → partition, concurrent edits, reconnection, evidence file sync, TrustVault pack verification, unauthorized operations).
- E2E (Playwright, two browser contexts): QR identification from an image, offline work with files, WebRTC reconnection, convergence and approval.

## Status labels
FieldOps workflows `REAL` after the integration and e2e tests pass. Camera capture uses `<input type=file capture>`; scanning a QR code from a live camera stream is `EXPERIMENTAL` (BarcodeDetector where available); decoding from an image file is tested.
