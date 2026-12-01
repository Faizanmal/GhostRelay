# ADR 0025 — FlowEngine: graph schema v1, IR, connector idempotency, durable queues

Status: Accepted (2026-11-15). Refines ADR 0011. Decides spike S-05.

## Context
FlowEngine must run workflows on the field node (browser, IndexedDB ledger) during outages, continue local actions, queue cloud-dependent ones durably, never duplicate external side effects, and never run untrusted code in the application process.

## Decision
1. **Graph and IR.** The editor edits a Zod-validated graph (`schemaVersion: 1`, strict: unknown node types and fields are rejected). `compile()` validates it (one trigger, no cycles, reachability, ports, variable references against ancestors, allowlisted HTTP origins, approval dominance for nodes that send data off the node, size and budget limits) and produces an IR with defaults applied, successors per port, locality, risk, idempotency, retry policy, approval guards, topological order and a SHA-256 over its RFC 8785 canonical JSON. Publishing appends the graph and IR hash; the projector recompiles and accepts the version only when the hashes match. Published versions are immutable.
2. **Expressions (S-05).** A JSON-AST language with a pure interpreter: step budget (2000), depth limit (32), safe integers only, no prototype access, no `eval`/`Function`. CEL-js and JSON Logic were considered: JSON Logic has no budget and its operator set is extensible at runtime (`add_operation`); CEL needs a parser dependency and float semantics. Our evaluator is ~250 lines, is not a cryptographic or consensus primitive (AGENTS.md rule 4), and is property-tested for termination.
3. **Execution.** Instance state is a fold of `workflow.*` ledger events (`wf_instances`). A pure `plan(ir, row, now)` decides the next action; `FlowRuntime` turns actions into events and connector calls. Only the owner device at the current epoch advances an instance; other devices' and stale-epoch step events are ignored and flagged `duplicateRisk` when they reported effects. Takeover raises the epoch. Terminal states absorb. XState (ADR 0011) is not used: the instance machine is small and the fold is the persisted state, so a library interpreter would add a second state representation.
4. **Effects.** `workflow.step.started` (write-ahead) precedes every connector call; an in-memory set prevents a second concurrent invocation of a step key. Idempotency key = SHA-256(stepKey#generation). Connector classes: `natural` (tasks, incidents, notifications: record ids derived from the key), `keyed` (HTTP with `Idempotency-Key`, AI), `none` (HTTP declared non-idempotent: never retried after an ambiguous outcome; dead-lettered as `ambiguous`). Restart with a started step and no result: retry with the same key for natural/keyed, dead-letter otherwise.
5. **Locality and queues.** Each node is `offline`, `edge` (LAN/loopback host) or `cloud`. When the needed locality is unavailable, the step is recorded as `workflow.step.deferred{reason: *-unavailable}` without consuming an attempt and resumes, oldest first, when connectivity returns. Other instances keep running.
6. **Retries and dead letters.** Exponential backoff with deterministic jitter (hash of step key and attempt), capped at 1 h. After the last attempt, or on permanent errors, budget exhaustion or approval mismatch, `workflow.step.deadlettered`. Humans resolve with retry (new key generation), skip or abort.
7. **Approvals.** `workflow.approval.requested` carries a preview of the resolved inputs of the off-node actions it guards and a params hash; decisions need an operator role; the guarded action dead-letters if its inputs differ from the approved preview. A rejection concurrent with an approval wins until the guarded step starts.
8. **No untrusted code.** There is no script node. Templates only substitute variables. HTTP responses and AI output are size-capped, sanitized to canonical JSON and stored as data.
9. **Test runs** compile and execute on a throwaway in-memory kernel with simulated connectors; results are labeled `TEST`.

## Versions
`@xyflow/react` 12.12.1 (MIT), npm registry checked 2026-11-15. No other new runtime dependency (`@noble/hashes` 2.4.0 and Zod already in the stack).

## Consequences
- Exactly-once across partitions is still not provided (ADR 0004). Takeover during a partition can duplicate an effect; it is detected and shown (`duplicateRisk`).
- Schedules fire only on the publishing device while its runtime is active, without backfill.
- Graphs are acyclic. Repetition uses retries or a new run.
- Deferred: parallel fork/join, compensation, Automerge co-editing of drafts (drafts are per device), human-device attestation of approvals.
