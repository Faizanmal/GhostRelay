# Requirements: FlowEngine (visual autonomous workflows)

## Introduction
Versioned workflow definitions, event-sourced instances, approval gates, owner/epoch fencing, outbox effects, visual designer. Architecture: `docs/architecture/08`, ADR 0011. Properties P-WF-*.

## Requirements

### R1 Definitions
1. WHEN a definition is published, THE system SHALL validate its schema and statically analyze it (reachability, termination or wait, T2+ actions guarded by approval) and append `workflow.definition.published` with the graph hash.
2. Published versions SHALL be immutable.
3. Expressions SHALL be pure, bounded and terminate within a step budget (P-WF-8).

### R2 Instances
1. WHEN a trigger event matches, THE system SHALL start at most one instance per `instanceKey = hash(defId, triggerEventId)`.
2. THE instance state SHALL be deterministic from the definition and ordered events (P-WF-1), and terminal states SHALL be absorbing (P-WF-4).
3. WHEN an instance has pending approval, no action node ≥ T2 SHALL execute until a VALID matching approval exists at execution time (P-WF-3).

### R3 Execution
1. ONLY the owner at the highest epoch SHALL emit step events for an instance. Lower-epoch results SHALL not change instance state (P-WF-7).
2. THE executor SHALL claim effects via outbox rows keyed `instance:epoch:step` with at most one in-flight invocation (P-WF-2) and pass the key to executors as the idempotency key.
3. Non-idempotent effects SHALL require approval, a write-ahead `workflow.effect.started` event, and SHALL enter `needs_human_resolution` after an ambiguous crash (P-WF-6).
4. Failed steps with declared compensations SHALL run compensations in reverse completion order (P-WF-5).
5. Retries SHALL use bounded exponential backoff with jitter.

### R4 Timers and waits
1. A timer SHALL fire only when both the local clock and `T_ref` reach `fireAt`.

### R5 Takeover
1. Takeover SHALL increment the epoch. If effects are pending, it SHALL require T2 approval. Stale-epoch effects SHALL be flagged `duplicate-risk`.

### R6 Safety with suspect inputs
1. Events with `SUSPECT` status SHALL not satisfy triggers, waits or approvals, and SHALL cause `skipped_suspect` effects.

### R7 Replay safety
1. During replay or rebuild, no executor SHALL be invoked and no events appended (P-REPL-2).

### R8 Designer
1. THE visual designer SHALL validate live using the same analyzer, support offline co-editing drafts via Automerge, and display risk tiers and approval requirements per node.

### R9 Built-in actions
1. THE initial action registry SHALL include: `emit_event`, `create_task`, `notify_local` (UI/local), `run_agent` (propose-only), `set_twin_assertion` (T2), `call_http` (T2, allowlisted, `EXPERIMENTAL`).
