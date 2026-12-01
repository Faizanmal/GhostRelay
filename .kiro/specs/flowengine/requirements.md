# Requirements: FlowEngine (local-first visual workflows)

## Introduction
Versioned workflow graphs compiled to an executable intermediate representation (IR), event-sourced instances on the Ghost Kernel ledger, connector-based effects with idempotency, durable queues for unavailable services, human approval gates and a React Flow editor. Architecture: `docs/architecture/08-workflows.md`, ADR 0011, ADR 0025. Properties P-WF-*.

Revision 2026-11-15: rewritten for the full node set, locality classes, connectors, dead letters, templates and the equipment anomaly workflow. Items not in this release are listed in R14.

## Glossary
- **Graph**: the editable workflow document (nodes, edges, positions), schema version 1.
- **IR**: the compiled, validated, hash-identified program executed by the runtime.
- **Step key**: `instanceId:nodeId:visit`, the idempotency key of one node execution.
- **Locality**: `offline` (needs nothing but the local node), `edge` (needs a LAN service), `cloud` (needs the internet).
- **Owner**: the device that executes an instance at the current epoch.

## Requirements

### R1 Graph schema and IR
1. THE graph schema SHALL be versioned (`schemaVersion: 1`) and validated with Zod; unknown node types and unknown fields SHALL be rejected.
2. WHEN a graph compiles, THE system SHALL produce an IR with normalized nodes, successors per port, locality, risk tier, idempotency class, budgets and a SHA-256 hash over its canonical JSON.
3. WHEN a definition is published, THE system SHALL append `workflow.definition.published` with the graph, IR hash and an incremented version; published versions SHALL be immutable and listed as version history.

### R2 Validation
1. THE validator SHALL report, per node: missing or extra trigger, unreachable nodes, cycles (graphs are acyclic; loops are expressed with retries), missing branch ports, invalid expressions, unknown variables in templates, budget limits, and HTTP targets outside the allowlist.
2. Every path from the trigger to a node that sends data off the node (HTTP, AI) SHALL pass an approval node (approval dominance); otherwise publishing SHALL fail.
3. THE editor SHALL show validation results live using the same validator.

### R3 Node types
1. Triggers: manual (with input), local ledger event (type and condition), schedule (interval, fires only while a runtime is active, no backfill), telemetry threshold (TwinForge `twin.alert.raised` with severity, metric, entity and value conditions).
2. Logic: condition (true/false ports), transform (assign variables from expressions), delay (duration or until a computed time), end.
3. Actions: create task, create incident, notification, human approval (approve/reject/timeout ports), AI action (advisory output only), HTTP connector.
4. Expressions SHALL be a JSON AST evaluated by a pure interpreter with a step budget, depth limit and integer-only arithmetic. No JavaScript or Python from workflows SHALL execute in the application process.

### R4 Locality and connectivity
1. Each node SHALL be classified offline-capable, edge-capable or cloud-required, shown in the editor.
2. WHILE a required service is unavailable, THE runtime SHALL continue offline-capable steps of other instances and SHALL durably queue the waiting step (`workflow.step.deferred`) without consuming retry attempts.
3. WHEN connectivity returns, queued steps SHALL resume in order of queueing.

### R5 Execution
1. THE runtime SHALL start at most one instance per `instanceKey` (definition version and trigger event or schedule slot).
2. Instance state SHALL be a deterministic fold of ledger events (P-WF-1); terminal states SHALL be absorbing (P-WF-4).
3. Only the owner device at the highest epoch SHALL execute steps; results from lower epochs or non-owners SHALL not change state and SHALL be flagged `duplicate-risk` when they carried effects (P-WF-7).
4. THE runtime SHALL enforce execution budgets: maximum steps per instance, expression steps, attempts per node, and payload size.
5. Failed steps SHALL retry with bounded exponential backoff and deterministic jitter; after the last attempt the step SHALL move to the dead-letter queue, where a human can retry, skip or abort.
6. On restart THE runtime SHALL resume every running instance from the ledger. An effect with a write-ahead `workflow.step.started` and no result SHALL be retried with the same idempotency key when its connector is idempotent, and SHALL go to the dead-letter queue as `ambiguous` otherwise (P-WF-6).
7. At most one invocation per step key SHALL be in flight on a node (P-WF-2).

### R6 Idempotency of external effects
1. Connectors SHALL declare their idempotency: natural (deterministic record ids derived from the step key), keyed (`Idempotency-Key` header), or none.
2. Non-idempotent HTTP requests SHALL require approval and SHALL never be retried automatically after an ambiguous outcome.

### R7 Approvals
1. Approval nodes SHALL append `workflow.approval.requested` with a preview of the guarded inputs and a params hash, and wait for `workflow.approval.decided` by an owner, admin or operator. Agents and automation SHALL never decide.
2. A guarded action SHALL execute only when a matching approval exists and its params hash equals the hash of the inputs at execution time (P-WF-3); expiry SHALL take the timeout port.

### R8 History and inspection
1. Every step start, completion, failure, deferral, dead letter and decision SHALL be a signed ledger event (durable execution history).
2. THE UI SHALL visualize instance progress on the graph, list instances, and show per-step inputs, outputs, attempts, errors and timing.

### R9 Test runs
1. A test run SHALL execute a definition against simulated connectors and a supplied trigger input, append nothing to the ledger, and show the per-step trace labeled `TEST`.

### R10 Templates
1. THE editor SHALL offer templates, including the equipment anomaly workflow: threshold trigger → inspection task → incident → approval → AI investigation (queued until connectivity returns) → notification.

### R11 Editor
1. THE React Flow editor SHALL support adding, connecting, configuring, deleting and arranging nodes, live validation, publishing, version history and keyboard access to node configuration.

### R12 Security
1. HTTP connectors SHALL be restricted to an allowlist of origins, timeouts and response size limits; responses are untrusted data. Secrets SHALL not be stored in graphs.
2. AI output SHALL be stored as data and never executed or turned into actions without a further approval.

### R13 Testing
1. Unit, integration and property-based tests SHALL cover: expression termination, validator vs reference cycle detection, determinism, approval gate, terminal absorption, epoch fencing, crash consistency with idempotent connectors, offline queueing and the anomaly workflow end to end.

### R14 Deferred (not in this release)
1. Parallel fork/join and compensation (saga) nodes.
2. Automerge co-editing of drafts (drafts are local to the editor and published as ledger events).
3. Takeover UI (the command and fencing are implemented and tested).
4. Human-device attestation (T2) for approvals.
