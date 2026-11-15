# FieldOps API (local, offline-first)

Status: `REAL` (implemented in `packages/fieldops`, tested by `src/workflow.test.ts`, `src/properties.test.ts` and `apps/web/e2e/fieldops.spec.ts`). ADR 0023. Data never goes through the hub: commands sign events on the device, RelayNet syncs them.

## Command API
`execute(ctx: FieldOpsContext, command: Command): Promise<{ id, events }>`

`FieldOpsContext = { kernel, deviceId, actor, evidence?: EvidenceStore, newId? }`. `EvidenceStore` is a port with `has/get/put(hash, bytes, mime)/meta?`; RelayNet's `MemoryBlobStore`, `DexieBlobStore` and `FileBlobStore` implement it.

The command is parsed by `CommandSchema` (Zod discriminated union on `op`), then checked against the local projection, then appended. Errors:

| Error | When |
| --- | --- |
| `FieldOpsError("ValidationError")` | Schema failure, answer does not fit the checklist item, empty or oversized file |
| `FieldOpsError("NotFound")` | Referenced asset, work order, site, team, template, target is not in the local ledger |
| `FieldOpsError("PreconditionFailed")` | State does not allow it (transition not allowed, required answers missing, open tasks, own handover, unknown member, field user not assigned) |
| `FieldOpsError("SeparationOfDuties")` | Approver completed or is assigned to the work order |
| `KernelError("AuthzError")` | The role may not emit the event (causal authorization, ADR 0021) |

| `op` | Fields | Event(s) | Roles |
| --- | --- | --- | --- |
| `site.define` | siteId?, name | `workspace.site.defined` | operators |
| `asset.register` | assetId?, name, kind, siteId | `asset.registered` | operators |
| `asset.rename` / `asset.relocate` / `asset.retire` | assetId, … | `asset.renamed` / `asset.relocated` / `asset.retired` | operators (retire: admins) |
| `asset.setStatus` | assetId, status, reason | `asset.status.set` | field (restoring `operational` needs operators) |
| `passport.update` | assetId, field, value | `asset.passport.updated` | operators |
| `template.define` | templateId?, name, assetKind\|null, everyDays, items[] | `inspection.template.defined` (version = latest + 1) | operators |
| `inspection.schedule` | inspectionId?, assetId, title?, templateId\|null, dueDay\|null | `inspection.scheduled` v2 (current template version) | operators |
| `inspection.answer` | inspectionId, itemId, value, note | `inspection.item.answered` | field |
| `inspection.finding` | inspectionId, severity 1–5, text | `inspection.finding.recorded` | field |
| `inspection.decide` | inspectionId, result, basis | `inspection.result.decided` | operators |
| `inspection.close` | inspectionId | `inspection.closed` (refused with missing/conflicting answers) | operators |
| `incident.declare` / `incident.severity` / `incident.transition` / `incident.note` | … | `incident.*` | field (resolve/close: operators) |
| `workorder.create` | workOrderId?, title, description, priority, assetId\|null, siteId?, dueDay\|null, requiresApproval, origin\|null | `workorder.created` | operators |
| `workorder.assign` | workOrderId, assignee\|null, teamId\|null | `workorder.assigned` | operators |
| `workorder.priority` / `workorder.reschedule` | workOrderId, priority / dueDay | `workorder.priority.changed` / `workorder.rescheduled` | operators |
| `workorder.transition` | workOrderId, to, note | `workorder.status.changed` (from = projected status) | field (cancel/close: operators) |
| `workorder.decide` | workOrderId, decision approve\|reject, note | `workorder.approval.decided` | operators, not the completer or assignee |
| `task.create` | taskId?, title, siteId?, assetId, priority, workOrderId, dueDay | `task.created` v3 | operators |
| `task.assign` / `task.transition` / `task.check` | … | `task.assigned` / `task.status.changed` / `task.checklist.completed` | operators / field / field |
| `handover.submit` | handoverId?, shiftDay, shift, siteId, toTeamId, summary, openItems[] | `shift.handover.submitted` | field |
| `handover.acknowledge` | handoverId, note | `shift.handover.acknowledged` (not the author) | field |
| `comment.add` | target, text | `comment.added` | field |
| `evidence.attach` | target, bytes, name, mime, note | file stored, then `evidence.attached` | field |
| `team.define` / `team.addMember` / `team.removeMember` | … | `team.*` | operators |

Targets: `{ type: asset | workorder | task | inspection | incident | handover, id }`. Days: integers `YYYYMMDD`.

## Queries (`packages/fieldops/src/queries.ts`)
`searchAssets(filter)`, `assetDetail`, `kinds`, `listWorkOrders(filter: status, priority, assignee, teamId, siteId, assetId, text, openOnly)`, `workOrderDetail` (tasks and progress), `inspectionView` (checklist with candidates and conflicts), `dueInspections(today, horizon)`, `calendar(from, to, today)`, `myWork(actor, today)`, `dashboard(today)`, `commentsFor`, `evidenceFor`, `evidenceFileState(store, row)` (verified / waiting / corrupt, peers that confirmed), `activity(target)` (TrustVault-verified history), `exportEvidencePack`, `unsyncedByTarget`, `fieldOpsConflicts`.

## Conflict rules
| Data | Rule while concurrent values exist |
| --- | --- |
| Passport field, inspection answer, template version, team name | All values kept and shown; a write that sees them resolves |
| Work order priority | Highest applies |
| Work order due day | Earliest applies |
| Work order assignment | Unresolved (no assignee), candidates shown |
| Work order status | Declared `from` must match; stale transitions rejected and logged |
| Approval vs concurrent rejection | Rejection prevails, also after close-out |
| Team members | Observed-remove set: a concurrent add survives a remove |
| Asset status, incident severity, inspection result | Kernel rules: most restrictive / most severe / disputed blocks close |

## Read models
`fo_passports`, `fo_workorders`, `fo_task_meta`, `fo_templates`, `fo_inspection_meta`, `fo_handovers`, `fo_evidence`, `fo_comments`, `fo_teams`, owned by the `fieldops` projector. Rebuildable from the ledger.

## Asset QR labels
Payload `GRASSET1|<workspaceId>|<assetId>` (identifiers only, no data or secrets). `parseAssetQr(text, ws)` refuses other workspaces and foreign codes.
