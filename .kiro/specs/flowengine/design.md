# Design: FlowEngine

Revision 2026-11-15 (ADR 0025). Refines `docs/architecture/08-workflows.md`.

## Package `packages/flowengine`

| Module | Responsibility |
| --- | --- |
| `expr` | JSON-AST expression evaluator (pure, step budget, depth limit, integers only), templates `{{path}}`, variable references |
| `schema` | Graph schema v1 (Zod): nodes with typed config per type, edges with ports, positions, allowed HTTP origins |
| `catalog` | Node type catalog: label, category, ports, locality, risk, idempotency, config fields (drives the editor) |
| `compile` | Validator (issues per node) and compiler to IR with SHA-256 hash over canonical JSON |
| `events` | `workflow.*` ledger events |
| `projector` | `wf_definitions`, `wf_instances` (instance state with steps), pure fold with owner and epoch fencing |
| `interpreter` | `plan(ir, instance, now)`: the next action of an instance (pure) |
| `connectors` | Connector interface, HTTP (allowlist, timeout, size cap, `Idempotency-Key`), AI (OpenAI-compatible chat API, advisory output), local actions port, simulated connectors |
| `runtime` | `FlowRuntime`: triggers, pump loop, retries, deferral, dead letters, in-flight guard, connectivity |
| `testrun` | Test runs on a throwaway in-memory kernel with simulated connectors |
| `templates` | Workflow templates incl. equipment anomaly |
| `commands` | Publish, enable, manual start, approve, resolve dead letter, cancel, takeover |

The web app (`/flows/[ws]`) composes the runtime with FieldOps (tasks, incidents), browser `fetch` and connectivity, and renders the React Flow editor (`@xyflow/react` 12.12.1).

## Instance state machine

```mermaid
stateDiagram-v2
  [*] --> running: workflow.instance.started
  running --> waiting_approval: approval.requested
  waiting_approval --> running: approval.decided / timeout
  running --> waiting: step.deferred (delay, retry backoff)
  running --> deferred: step.deferred (service unavailable)
  deferred --> running: connectivity returns (step.started)
  waiting --> running: time reached
  running --> dead_letter: step.deadlettered (attempts, ambiguous, budget, approval mismatch)
  dead_letter --> running: deadletter.resolved retry / skip
  dead_letter --> failed: deadletter.resolved abort
  running --> completed: instance.finished
  running --> cancelled: instance.cancelled
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

## Step protocol (effects)
1. `plan` returns `execute(node, input)`. If the node's locality is unavailable: append `step.deferred{reason}` once and wait.
2. Append `step.started{attempt, input}` (write-ahead record), mark the step key in flight locally.
3. Call the connector with `idempotencyKey = sha256(stepKey)`.
4. Append `step.completed{output, port}` or `step.failed{retryable, retryAt}`; after the last attempt, `step.deadlettered`.
5. Restart with `started` and no result: idempotent connector → attempt again with the same key; otherwise `step.deadlettered{reason: ambiguous}`.

Connector idempotency: tasks and incidents use record ids derived from the step key (a second create is a no-op); HTTP sends `Idempotency-Key` when declared keyed, and requests declared non-idempotent are never retried; AI calls are retried (output is advisory and recorded once).

## Variables
`trigger` (kind, event type, payload or input), `vars` (transform assignments), `nodes.<id>` (outputs). Values are canonical JSON (no floats). HTTP and AI outputs are sanitized: non-integer numbers become strings, sizes are capped.

## Approvals
`approval.requested{preview, paramsHash, expiresAt}`: preview holds the resolved inputs of the guarded effect nodes (the effect nodes that this approval dominates without another approval in between). At execution, a guarded node's resolved input must equal its preview, or the step dead-letters (`approval-mismatch`). Decisions need an operator role. A rejection that did not see the approval wins while the guarded step has not started.

## Triggers
- manual: command with input.
- event / threshold: the runtime scans VALID ledger events with Lamport time above the definition's publication; by default only the device that authored the trigger event starts the instance (`startOn: author`), so peers do not race. `instanceId = sha256(defId|version|eventId)`.
- schedule: interval slots `floor(now/interval)`, only on the publishing device, only while its runtime runs, no backfill.

## Ownership and fencing
The starting device owns the instance at epoch 1. Events from other devices or lower epochs do not change state. If they report an effect, the instance is flagged `duplicateRisk`. Takeover is an operator command that raises the epoch.

## Budgets
maxSteps per instance (default 100, max 500), expression step budget 2000 and depth 32, attempts per node (default 3, max 10), HTTP timeout 10 s and response cap 64 KiB (8 KiB stored), graph ≤ 100 nodes and ≤ 40 KiB canonical JSON.

## Testing
Property tests: expression termination (fuzzed ASTs), validator cycle detection vs reference DFS, determinism of the fold under re-folding, approval gate, terminal absorption, epoch fencing, crash consistency (crash at every connector boundary, restart, effect count ≤ 1 per key for idempotent connectors, ambiguous → dead letter). Integration: anomaly workflow end to end on a kernel with offline and online phases and a local HTTP test server standing in for the AI endpoint.
