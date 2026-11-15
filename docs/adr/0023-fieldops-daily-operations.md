# ADR 0023: FieldOps daily operations on the Ghost Kernel

Status: Accepted (2026-11-14). Spec: `.kiro/specs/fieldops/`. Supersedes the FieldOps package/app layout in `docs/architecture/01-components.md` (separate `apps/field-pwa`).

## Context
FieldOps must be a complete daily-use operations application (assets and passports, work orders, tasks, inspections with dynamic checklists, incidents, shift handovers, evidence files, comments and activity, teams and calendar) that works offline after the device is admitted, and integrates with the kernel (ADR 0021), RelayNet (ADR 0022) and TrustVault. The kernel already owns tasks, inspections, incidents and assets as built-in aggregates.

## Decision
1. **Package** `@ghostrelay/fieldops`: event definitions, one `fieldops` projector, a Zod command API with preconditions, local queries. It depends on `@ghostrelay/kernel/core` and `@ghostrelay/trustvault` only. File storage is an injected `EvidenceStore` port (RelayNet's blob stores satisfy it structurally), so the domain module never imports a transport (C-31).
2. **Registry**: `fieldOpsRegistry()` = kernel catalog with `task.created` v3 (`workOrderId`, `dueDay`) and `inspection.scheduled` v2 (`templateId`, `templateVersion`, `dueDay`), with pure upcasters, plus 16 FieldOps event types. Kernel projectors read only fields present in every version. Devices with the default registry store FieldOps events as unknown types (verified, not projected) and relay them.
3. **Single owner**: the `fieldops` projector owns every `fo_*` table. It reads only its own tables.
4. **No last-write-wins for decisions**: MVR for passport fields, template versions, answers and team names; highest priority and earliest due day while in conflict; assignment unresolved while in conflict; work order transitions validated against the declared `from`; approvals with separation of duties enforced in the projection (forged events are refused there, not only in the UI); a rejection concurrent with an approval prevails (deny-overrides), including after close-out; team membership is an observed-remove set.
5. **Recurring inspections** are computed locally from template intervals and the last closed inspection. No scheduler emits events (an effect scheduler would need the keyed outbox, which does not exist yet).
6. **Dates** are integer days `YYYYMMDD`. Projections derive days from the advisory wall clock in UTC only, so every replica computes the same state.
7. **Evidence**: bytes are hashed (SHA-256) and stored locally first, then `evidence.attached` is appended. Files sync later over live sessions (RelayNet `BLOB_WANT`/`BLOB`/`BLOB_ACK`, chunked and verified). Bundles and QR carry events only.
8. **Activity history** is assembled from the ledger at query time and re-verified by TrustVault (`verifiedHistory`); records export as signed evidence packs.
9. **UI** lives in `apps/web` `/field/[ws]` (Operations tab). It stays mounted across tabs so open records survive transport work.

## Alternatives considered
- Editing kernel event definitions in place: rejected; the kernel owns them and its tests use the default registry.
- One projector per FieldOps aggregate: rejected; work orders, tasks and inspections reference each other and cross-projector reads would break table ownership.
- Generating recurring inspection events automatically: rejected for now (needs an effect scheduler; replay must never cause effects).
- Carrying files in bundles: deferred; bundle size limits and QR throughput make it impractical for photos. Documented as a limitation.

## Consequences
- Assignment scope for field users (only their own work orders) is enforced in the command layer only; the ledger authorizes by role (requirements R10.3).
- Approvals are signed by the approver's device; a separate human-device attestation (T2) is not implemented.
- Two bugs in committed RelayNet code were found while integrating and fixed with regression tests: sealed frames above 8192 base64 characters failed authentication (C-29), and local events were never marked shared (C-32).
- Live camera scanning required `Permissions-Policy: camera=(self)` (C-33).

## Versions
No new third-party dependencies. FieldOps uses Zod (catalog), the kernel and TrustVault. Validated 2026-11-14.
