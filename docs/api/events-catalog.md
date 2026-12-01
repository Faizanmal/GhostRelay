# Ledger Event Catalog (design)

Naming: `<namespace>.<entity>.<past-tense-verb>`. Payloads are validated by Zod schemas in the owning package. `Tier` is the risk tier of the capability required to append. Payloads contain no floats (ADR 0006). `Attest` marks events that require a human-device attestation.

| Type | Owner | Tier | Attest | Payload (summary) |
| --- | --- | --- | --- | --- |
| `org.genesis` | trustvault | T3 | root | `orgName`, `rootPub`, `suite`, `createdAt` |
| `org.root.rotated` | trustvault | T3 | root+new | `oldPub`, `newPub` |
| `identity.principal.created` | trustvault | T2 | yes | `principalId`, `kind`, `display` |
| `identity.device.enrolled` | trustvault | T2 | yes | `devicePub`, `principalId`, `kind`, `roles[]`, `scope`, `notAfter`, `platform` |
| `identity.device.activated` | trustvault | T1 | device PoP | `devicePub` |
| `identity.lease.renewed` | trustvault | T1 | no | `devicePub`, `notAfter` |
| `identity.device.revoked` | trustvault | T3 | yes | `devicePub`, `reason` |
| `identity.role.defined` | trustvault | T2 | yes | `roleId`, `version`, `capabilities[]` |
| `identity.grant.issued` / `.revoked` | trustvault | T2 | yes | `grantId`, `subject`, `role|capability`, `scope`, `notBefore`, `notAfter` |
| `identity.admin.removed` | trustvault | T3 | M-of-N | `principalId`, `cosigs[]` |
| `evidence.equivocation.detected` | trustvault | T1 | no | `device`, `seq`, `eventA`, `eventB` |
| `evidence.review.resolved` | trustvault | T2 | yes | `eventIds[]`, `decision`, `note` |
| `checkpoint.signed` | trustvault | T1 | no | `frontier[]`, `merkleRoot`, `count` |
| `doc.created` | trustvault/kernel | T1 | no | `docId`, `kind`, `aclRef` |
| `doc.checkpointed` | trustvault/kernel | T1 | no | `docId`, `heads[]`, `changeCount`, `stateHash` |
| `doc.archived` | trustvault/kernel | T2 | yes | `docId`, `reason` |
| `data.shredded` | trustvault | T3 | M-of-N | `scope`, `eventIds[]|subject`, `reason` |
| `task.created` | fieldops | T1 | no | `taskId`, `title`, `site`, `zone`, `bodyDocId`, `due?` |
| `task.assigned` | fieldops | T1 | no | `taskId`, `assignee` |
| `task.status.changed` | fieldops | T1 | no | `taskId`, `from`, `to`, `note?` |
| `task.verified` | fieldops | T2 | yes | `taskId`, `verifier` |
| `incident.declared` | fieldops | T1 | no | `incidentId`, `severity`, `title`, `notesDocId` |
| `incident.state.changed` | fieldops | T1 | no | `incidentId`, `from`, `to` |
| `report.submitted` | fieldops | T1 | no | `reportId`, `formId`, `answers`, `blobRefs[]` |
| `stock.adjusted` | fieldops | T1 | no | `item`, `delta` (integer), `reason` |
| `twin.kind.defined` | twinforge | T2 | yes | `kind`, `version`, `propertyDefs`, `states` |
| `twin.entity.defined` / `.retired` | twinforge | T2 | yes | `entityId`, `kind`, `props`, `site`, `zone` |
| `twin.relationship.defined` | twinforge | T2 | yes | `relId`, `src`, `dst`, `rel` |
| `twin.rule.defined` | twinforge | T2 | yes | `ruleId`, `expr`, `hysteresisMs`, `entityIds[]` |
| `twin.alert.raised` / `.cleared` | twinforge | T1 | no | `alertKey`, `ruleId`, `entityId`, `windowStart`, `simulated` |
| `twin.state.changed` | twinforge | T1 | no | `entityId`, `from`, `to`, `cause`, `simulated` |
| `twin.state.asserted` | twinforge | T2 | yes | `entityId`, `state`, `reason`, `expiresAt` |
| `twin.reading.summarized` | twinforge | T1 | no | `streamId`, `windowStart`, `windowMs`, `minScaled`, `maxScaled`, `avgScaled`, `scale`, `simulated` |
| `workflow.definition.published` | flowengine | T1/T2 | T2 if effects | `defId`, `version`, `graphHash`, `graphBlob` |
| `workflow.instance.started` | flowengine | T1 | no | `instanceId`, `defId`, `version`, `owner`, `epoch`, `triggerEvent` |
| `workflow.step.scheduled` | flowengine | T1 | no | `instanceId`, `stepId`, `epoch`, `inputHash` |
| `workflow.effect.started` | flowengine | T1 | no | `effectKey` (write-ahead for non-idempotent) |
| `workflow.step.completed` / `.failed` | flowengine | T1 | no | `instanceId`, `stepId`, `epoch`, `resultRef`/`error`, `retryable` |
| `workflow.instance.takeover` | flowengine | T1/T2 | T2 if effects pending | `instanceId`, `newOwner`, `epoch` |
| `workflow.instance.completed` / `.failed` / `.cancelled` | flowengine | T1 | no | `instanceId`, `reason?` |
| `approval.requested` | flowengine/mind/kernel | T1 | no | `requestId`, `action`, `paramsHash`, `risk`, `required`, `expiresAt`, `taintSources[]` |
| `approval.granted` / `.denied` | kernel | T2 | **yes, human** | `requestId`, `paramsHash`, `comment?` |
| `agent.run.requested` / `.started` | mind | T1 | no | `runId`, `agent`, `goalHash`, `modelDigest`, `promptHash`, `toolsHash`, `params` |
| `agent.tool.called` / `.returned` | mind | T0/T1 | no | `runId`, `tool`, `argsHash`, `taint`, `resultRef` |
| `agent.proposal.created` | mind | T1 | no | `proposalId`, `runId`, `action`, `paramsHash`, `risk`, `approvalRequestId` |
| `agent.run.completed` / `.failed` / `.cancelled` | mind | T1 | no | `runId`, `outputRef?`, `reason?` |
| `kb.source.added` | knowledge | T1 | no | `sourceRef`, `blobRef|docId`, `mime` |
| `kb.article.published` | knowledge | T1 | no | `articleId`, `docId`, `heads[]` |
| `replay.session.recorded` | timemachine | T1 | no | `sessionId`, `mode`, `atEvent`, `overridesHash` (no state writes) |
| `lab.experiment.defined` | blackout | T2/T3 | yes | `experimentId`, `scope`, `faults`, `abort`, `assertions` |
| `lab.experiment.started` / `.ended` / `.aborted` | blackout | T1 | no | `experimentId`, `result?` |
| `lab.report.published` | blackout | T1 | no | `experimentId`, `reportBlob`, `assertionResults` |
| `edge.model.registered` | edge | T2 | yes | `modelId`, `sha256`, `size`, `license`, `use`, `minProfile` |
| `edge.model.integrity_failed` | edge | T1 | no | `modelId`, `expected`, `actual` |
| `ext.<plugin>.*` | sdk | per manifest | per manifest | plugin-defined, schema registered at install |

Rules: new types require a catalog row, a Zod schema, an owner, a tier, projector handling (or explicit "ignored"), and tests. Unknown types from newer peers are stored and verified but not projected.

## Ghost Kernel v1 (implemented, `packages/kernel/src/domain/events.ts`)

Envelope: ADR 0021 §3. Roles come from `workspace.device.admitted` events in the event's causal past (trust anchors are owners). "Conflict rule" applies to concurrent events (neither in the other's causal past).

| Type | Schema | Payload | Roles | Conflict rule |
| --- | --- | --- | --- | --- |
| `workspace.created` | 1 | `name` | trust anchor, seq 1 | second creation rejected |
| `workspace.renamed` | 1 | `name` | owner, admin | MVR, `nameConflict` |
| `workspace.device.admitted` | 1 | `device, actor, roles[], label` | owner, admin (owner role only by owners) | roles union |
| `workspace.device.removed` | 1 | `device, reason` | owner, admin; anchors cannot be removed | deny-overrides: concurrent events of the device become SUSPECT |
| `workspace.site.defined` | 1 | `siteId, name` | owner, admin, operator | MVR name |
| `asset.registered` | 1 | `name, kind, siteId` | owner, admin, operator | second registration rejected |
| `asset.renamed` / `asset.relocated` | 1 | `name` / `siteId` | owner, admin, operator | MVR with conflict flag |
| `asset.status.set` | 1 | `status (operational, degraded, out_of_service), reason` | field and up; `operational` needs operator | MVR, most restrictive wins while in conflict |
| `asset.retired` | 1 | `reason` | owner, admin | later events rejected |
| `task.created` | 2 | v2: `title, siteId, assetId, priority`; v1: `title, site` (upcast: `site`→`siteId`, `assetId: null`, `priority: normal`) | owner, admin, operator | second creation rejected |
| `task.assigned` | 1 | `assignee` | owner, admin, operator | MVR: concurrent assignees kept, `assignee: null`, `assignmentConflict` |
| `task.status.changed` | 1 | `from, to, note` | field and up; `verified`/`cancelled` need operator | state machine; stale `from` recorded as rejected transition, `statusConflict` |
| `task.checklist.completed` | 1 | `itemId, label` | field and up | grow-only set |
| `inspection.scheduled` | 1 | `assetId, title` | owner, admin, operator | second schedule rejected |
| `inspection.finding.recorded` | 1 | `findingId, severity 1-5, text` | field and up | grow-only set |
| `inspection.result.decided` | 1 | `result (pass, conditional, fail), basis` | owner, admin, operator | MVR; different concurrent results → `disputed` |
| `inspection.closed` | 1 | none | owner, admin, operator | rejected unless exactly one decided result |
| `incident.declared` | 1 | `title, severity 1-5, assetId` | field and up | second declaration rejected |
| `incident.severity.changed` | 1 | `severity` | field and up | MVR, highest wins while in conflict |
| `incident.state.changed` | 1 | `from, to` | field and up; `resolved`/`closed` need operator | state machine with rejected transitions |
| `incident.note.added` | 1 | `noteId, text` | field and up | append in linearization order |

Unknown types (or newer schema versions) from newer peers are stored and verified when the device is a member, and are not projected.

## FieldOps v1 (implemented, `packages/fieldops/src/events.ts`, ADR 0023)

Registered by `fieldOpsRegistry()` together with the kernel catalog. Owner of every `fo_*` read model: projector `fieldops`. OPERATORS = owner, admin, operator; FIELD = OPERATORS + field.

| Type | Aggregate | Payload (v1 unless noted) | Roles | Conflict rule |
| --- | --- | --- | --- | --- |
| `task.created` v3 | task | v2 + `workOrderId\|null`, `dueDay\|null` (upcast v2→v3 with nulls) | OPERATORS | kernel |
| `inspection.scheduled` v2 | inspection | `assetId`, `title`, `templateId\|null`, `templateVersion\|null`, `dueDay\|null` (upcast v1→v2 with nulls) | OPERATORS | checklist copied from the template version in the scheduler's past |
| `asset.passport.updated` | asset | `field` (serial, manufacturer, model, installedOn, warrantyUntil, location, notes, criticality), `value` ≤ 500 | OPERATORS | MVR per field |
| `workorder.created` | workorder | `title`, `description`, `priority`, `assetId\|null`, `siteId`, `dueDay\|null`, `requiresApproval`, `origin {incident\|inspection, id}\|null` | OPERATORS | duplicate creation rejected |
| `workorder.assigned` | workorder | `assignee\|null`, `teamId\|null` | OPERATORS | MVR, unresolved while in conflict |
| `workorder.priority.changed` | workorder | `priority` | OPERATORS | MVR, highest applies |
| `workorder.rescheduled` | workorder | `dueDay\|null` | OPERATORS | MVR, earliest applies |
| `workorder.status.changed` | workorder | `from`, `to`, `note` | FIELD; `cancelled`/`closed` need OPERATORS | state machine, stale `from` rejected |
| `workorder.approval.decided` | workorder | `decision approve\|reject`, `note` | OPERATORS | separation of duties; concurrent rejection prevails |
| `inspection.template.defined` | template | `version`, `name`, `assetKind\|null`, `everyDays` 0–366, `items[≤50] {itemId, label, kind check\|number\|text\|choice, required, options?, min?, max?}` | OPERATORS | MVR per version; conflicting versions unused |
| `inspection.item.answered` | inspection | `itemId`, `value boolean\|int\|string`, `note` | FIELD | validated against the item; MVR per item |
| `shift.handover.submitted` | handover | `shiftDay`, `shift day\|evening\|night`, `siteId`, `toTeamId\|null`, `summary`, `openItems[≤100] {type, id}` | FIELD | duplicate rejected |
| `shift.handover.acknowledged` | handover | `note` | FIELD, not the author | set of acknowledgers |
| `comment.added` | comment | `target {type, id}`, `text` ≤ 2000 | FIELD | append-only |
| `evidence.attached` | evidence | `target`, `sha256`, `size` ≤ 25 MiB, `mime`, `name`, `note` | FIELD | append-only; file synced separately (RelayNet blobs) |
| `team.defined` | team | `name`, `siteId\|null` | OPERATORS | MVR name |
| `team.member.added` / `team.member.removed` | team | `member` (actor id) | OPERATORS | observed-remove set |

## TrustVault v1 (implemented, `packages/trustvault/src/events.ts`, ADR 0026)

Registered with `trustVaultEvents(workspaceId)` (a factory, because `trust.key.rotated` verifies a certificate bound to the workspace). No projector: custody histories and alert lists are folded on read from the linearized ledger. MANAGERS = owner, admin. CUSTODIANS = owner, admin, operator, field, auditor. RESPONDERS = owner, admin, operator, auditor.

| Type | Aggregate | Payload (v1) | Roles | Conflict rule |
| --- | --- | --- | --- | --- |
| `trust.key.rotated` | workspace | `oldDevice`, `newDevice` (key ids), `actor`, `nonce` (32 hex), `oldSig`, `newSig` (both keys over `ghostrelay/key-rotation/v1\0` ‖ canonical statement) | MANAGERS; `allow` rejects certificates that do not verify for this workspace | informational; authority changes come from the accompanying `workspace.device.admitted` / `removed` |
| `evidence.custody.recorded` | evidence_item (id = SHA-256 of the file) | `sha256`, `action` (collected, stored, transferred, received, sealed, exported, verified), `from\|null`, `to\|null`, `location` ≤ 200, `manifestId\|null`, `note` ≤ 500 | CUSTODIANS | all steps kept in linearization order; breaks flagged on read |
| `evidence.manifest.recorded` | evidence_manifest | `manifestId`, `subject {type, id}`, `items`, `events` (counts), `root` | CUSTODIANS | none (records that a manifest was issued) |
| `security.alert.raised` | security_alert (deterministic id `al-…`) | `kind`, `severity` (info, warning, critical), `subject` ≤ 200, `summary` ≤ 500, `evidence` ≤ 50 ids | CUSTODIANS | concurrent raises of the same id fold into one alert (`raisedCount`) |
| `security.alert.acknowledged` | security_alert | `resolution` (investigating, resolved, false-positive), `note` ≤ 500 | RESPONDERS | last in linearization order sets the status; all acknowledgements kept in history |

## GhostMind v1 (implemented, `packages/mind/src/events.ts`, ADR 0027)

Registered with `MIND_EVENTS`. No projector: runs are folded on read (`foldRuns`) from VALID events only. AGENT = `agent` (exclusive role). REQUESTERS = owner, admin, operator, field. DECIDERS = owner, admin, operator. MANAGERS = owner, admin.

| Type | Aggregate | Payload (v1) | Roles | Rule |
| --- | --- | --- | --- | --- |
| `mind.policy.set` | mind_policy:policy | `allowCloud`, `allowEdge`, `allowedActions[]`, `maxBudget`, `requireDistinctApprover`, `note` | MANAGERS | last VALID in linearization order applies |
| `mind.run.requested` | mind_run | `question` ≤ 500, `assetId\|null`, `incidentId\|null`, `budget` | REQUESTERS | first wins; agents start only requested runs |
| `mind.run.started` | mind_run | `graphVersion`, `promptHash`, `toolRegistryHash`, `providers[]` (id, kind, api, model, host), `budget`, `policyEvent\|null`, `resumed` | AGENT | one per start or resume after interruption |
| `mind.step.recorded` | mind_run | `node`, `attempt`, `status`, `elapsedMs`, `modelCalls`, `tokensIn`, `tokensOut`, `attempts[]` ≤ 12, `tools[]` ≤ 24 (agent, tool, argsHash, allowed, reason, refs, ms), `findings`, `rejected`, `note` | AGENT | one per node execution |
| `mind.run.reported` | mind_run | `status`, `reason`, `degraded`, `findings[]` ≤ 40, `rejected[]` ≤ 40, `sources[]` ≤ 80, `timeline[]`, `plan[]`, `risk\|null`, `usage`, `truncated` (≤ 60 KB) | AGENT | first wins |
| `mind.proposal.created` | mind_proposal | `runId`, `agent`, `origin` (rule\|model), `action` (closed union), `paramsHash`, `rationale`, `refs`, `taint`, `guardian {verdict, reasons}` | AGENT | id = hash(runId, action); first wins |
| `mind.proposal.decided` | mind_proposal | `runId`, `decision` (approve\|reject), `paramsHash`, `note` | DECIDERS | deny-overrides; must match the proposal's params hash; optional distinct approver |
| `mind.proposal.executed` | mind_proposal | `runId`, `outcome` (done\|failed\|skipped), `kind`, `resultRef\|null`, `detail` | DECIDERS | a `done` stops further execution |
| `mind.run.finished` | mind_run | `status`, `approved`, `rejected`, `reason` | AGENT | first wins |
