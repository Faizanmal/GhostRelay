# 08 — Workflow Execution Semantics (FlowEngine)

## 1. Definition

A workflow definition is an immutable, versioned JSON graph published by a ledger event (`workflow.definition.published {defId, version, graphHash}`). Definitions are validated against a Zod schema and a static analyzer (no unreachable nodes, all paths terminate or wait, every T2+ action preceded by an approval node or an explicit `approvalRef`).

Node types:

| Node | Semantics |
| --- | --- |
| `trigger` | `event` (ledger event pattern), `schedule` (cron, HLC-aware), `manual`, `threshold` (twin alert) |
| `action` | Calls a registered `EffectExecutor` (typed input/output, risk tier, idempotency flag) |
| `condition` | Pure expression over instance variables and event data. Expression language: CEL-subset (spike S-05 validates a library, fallback JSON Logic) |
| `approval` | Emits `approval.requested`, waits for grant/deny/timeout |
| `parallel` / `join` | Fork and join (all, any, N-of-M) |
| `wait` | Wait for duration or event, with timeout branch |
| `agent` | Starts a GhostMind run, waits for its proposal or result. Output is data, never an auto-executed action |
| `compensate` | Declares an inverse action for a prior action (saga) |

Expressions are pure and bounded (step-limited evaluation). No loops without a counter bound. No access to the clock except through an injected `now` value recorded at step start.

## 2. Instance state machine

```mermaid
stateDiagram-v2
  [*] --> Started: workflow.instance.started (owner, epoch=1)
  Started --> Running
  Running --> WaitingApproval: approval node reached
  WaitingApproval --> Running: approval.granted (params hash matches, not expired)
  WaitingApproval --> Failed: approval.denied / expired (policy)
  Running --> WaitingEvent: wait node
  WaitingEvent --> Running: event or timeout
  Running --> Compensating: step failed with compensations defined
  Compensating --> Failed: compensation done
  Running --> Completed: terminal node reached
  Running --> Suspended: owner unavailable / SUSPECT input / policy hold
  Suspended --> Running: workflow.instance.takeover (epoch+1, approval for T2+)
  Running --> Cancelled: human cancel
  Completed --> [*]
  Failed --> [*]
  Cancelled --> [*]
```

Terminal states have no outgoing transitions (P-WF-4).

## 3. Step execution protocol

```mermaid
sequenceDiagram
  participant O as Owner node (epoch e)
  participant L as Ledger
  participant OB as Outbox
  participant EX as Effect executor
  participant A as Approver (human)
  O->>L: workflow.step.scheduled {instance, step, epoch, inputHash}
  L-->>OB: projector creates effect intent key = instance:e:step
  alt step is T2+
    O->>L: approval.requested {action, paramsHash}
    A->>L: approval.granted {requestId, paramsHash}
    L-->>OB: intent becomes pending
  end
  OB->>EX: execute(effectKey, input) (idempotency key = effectKey)
  EX-->>OB: result or error
  OB->>L: workflow.step.completed {resultRef} or workflow.step.failed {error, retryable}
  L-->>O: projector advances instance state, schedules next steps
```

Key points:

1. **Only the owner device** (at the highest known epoch) emits step events for an instance. Other nodes project but do not execute. Ownership is assigned at `instance.started` (default: the device that evaluated the trigger, chosen deterministically by lowest deviceId among eligible nodes that observed the trigger event to avoid duplicate starts, plus dedupe on `instanceKey = hash(defId, triggerEventId)`).
2. **Outbox pattern**: a step's effect intent is created by the projector on first sight of the `step.scheduled` event, under the effect key. The executor claims it with a local state change (`pending → running`) in the same SQLite transaction that records intent, ensuring local at-most-once concurrent execution. A crash while `running` yields `at-least-once` retry on restart. Therefore executors must be idempotent or declare `idempotent: false`.
3. **Non-idempotent effects** (`idempotent: false`) require: (a) T2 approval, (b) a pre-execution `workflow.effect.started` event (write-ahead record), and (c) on restart with a `started` but no `completed` record, the step enters `needs_human_resolution` instead of auto-retry.
4. **Retries**: exponential backoff with jitter, bounded attempts, recorded in the outbox. Retry timing uses the monotonic clock port.
5. **Timers**: timers are stored as `wait` node state with `fireAt` as HLC wall time. Firing requires local `Clock.nowWallMs() >= fireAt` **and** `T_ref >= fireAt` (so a wound-back clock cannot fire early). Timers fire on the owner node. If the owner is offline, the timer fires after takeover or owner return (documented delay).
6. **Takeover**: `workflow.instance.takeover {instance, newOwner, epoch+1}` is T2 if any step has side effects pending, else T1. Higher epoch wins. Steps completed by a lower epoch **after** takeover are still recorded but marked `stale-epoch` and their results ignored by the projection (their external effects may have occurred: flagged `duplicate-risk`).
7. **Replay mode**: executor pool is disabled. The projector folds events only. Effect intents from replay are not created (P-REPL-2).
8. **SUSPECT inputs**: events with `authz_status = SUSPECT` do not satisfy triggers, wait-events or approvals. Effects whose source events are SUSPECT are marked `skipped_suspect`.

## 4. Delivery guarantees (honest statement)

| Scenario | Guarantee |
| --- | --- |
| Single node, crash anywhere | Resumes. Idempotent effects at-least-once with idempotency key (effectively-once if target honors key). Non-idempotent effects: never auto-retried after an ambiguous crash |
| Multi-node, owner partitioned, no takeover | Instance pauses. No duplicates |
| Multi-node, partition + takeover | Possible duplicate external effect from the stale owner. Detected on merge, flagged `duplicate-risk`, surfaced to humans. **Exactly-once across partitions is not provided** (impossible without consensus; ADR 0004) |
| Approval step | Never bypassed. No effect executes while approval is not VALID at execution time |

## 5. Determinism contract

Given the same ordered event inputs and definition, the instance state projection is identical (P-WF-1). Non-deterministic inputs (current time, random, agent output, external responses) enter only as recorded events or blobs.

## 6. Visual designer

React Flow canvas edits an in-memory graph that is validated live by the same analyzer used server-side. Drafts are an Automerge doc (`workflow-draft:<id>`) so teams can co-edit offline. **Publishing** is a ledger event (T1 for non-effect workflows, T2 if the graph contains T2+ actions).
