# ADR 0011 — Workflow semantics

Status: Accepted (2026-11-14). Expression library subject to spike S-05.

## Decision
- Definitions are immutable, versioned, hash-committed JSON graphs published via ledger events. Static analysis before publish.
- Instance progress is event-sourced. A single **owner device** with an **epoch** emits step events. Takeover increments the epoch (fencing). Higher epoch wins.
- Effects run only from the **outbox** keyed `instance:epoch:step`, with idempotency keys passed to executors. Non-idempotent effects require approval, a write-ahead `effect.started` event, and are never auto-retried after ambiguous crashes.
- Approvals are ledger events bound to a params hash. They expire.
- Expressions are pure, bounded and deterministic. Time enters only via recorded values.
- State machine implementation uses **XState 5.33.4** (MIT, provenance-attested) as the interpreter for instance-level statecharts where it simplifies correctness, wrapped so persisted state is the ledger projection, not XState's own persistence.
- Replay and rewind never invoke executors.

## Alternatives
Temporal/Cadence (needs a server cluster), BullMQ (needs Redis), Argo (Kubernetes). All violate local-first. Pure ad-hoc code rejected for correctness and testability.

## Consequences
No exactly-once across partitions (documented). Effect authors must declare idempotency. Visual designer validates against the same analyzer.

## Validation
P-WF-1..8, P-REPL-2, P-IDEM-4, crash-injection harness.
