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
