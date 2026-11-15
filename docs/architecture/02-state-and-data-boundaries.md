# 02 — Distributed State, Event Sourcing and CRDT Boundaries

## 1. Three stores, three jobs

| Store | Guarantees | Used for | Never used for |
| --- | --- | --- | --- |
| **Ledger** (signed immutable events, per-device hash chains forming a causal DAG) | Tamper evidence, attribution, causal ordering, non-repudiation | Facts, decisions, approvals, identity and authority, workflow progress, doc registry and checkpoints | Bulk content, high-rate telemetry, anything edited concurrently character by character |
| **Automerge documents** | Convergence of concurrent edits, offline merge | Rich text, lists, annotation maps, layouts | Authority, state transitions, approvals, anything needing audit attribution as a *fact* |
| **Blob store** (SHA-256 content-addressed) | Integrity by hash | Attachments, photos, model files, evidence packs, large agent I/O | Mutable data |

Derived data (read models, indexes, embeddings) is a projection (INV-3).

## 2. Ledger structure

Each device appends to its own chain. An event commits to:

- `prev`: hash of the previous event from the same device (`seq` increments by 1).
- `deps`: hashes of the latest *other-device* events the author had seen (the causal frontier, sorted, capped at 32 by summarizing into a checkpoint reference when larger).
- `payloadHash`: SHA-256 of the payload bytes (payload is stored beside the header so it can be crypto-shredded; see ADR 0018).

`id = SHA-256(JCS(header))`. `sig = Ed25519(domainTag || id)` with `domainTag = "ghostrelay/event/v1\0"`.

```mermaid
flowchart LR
  subgraph A["Device A chain"]
    A1["A1"] --> A2["A2"] --> A3["A3"]
  end
  subgraph B["Device B chain"]
    B1["B1"] --> B2["B2"]
  end
  subgraph C["Device C chain"]
    C1["C1"] --> C2["C2"]
  end
  A1 -. deps .-> B1
  B2 -. deps .-> A2
  C1 -. deps .-> A1
  A3 -. deps .-> C2
  A3 -. deps .-> B2
```

Properties:

- The ledger is a **grow-only set** of events (a G-Set CRDT over event ids). Merge is set union. Convergence of the set is trivial. This is the foundation for P-CONV-1.
- Events are immutable. Corrections are new events that reference the original (`corrects: eventId`).
- **Linearization** (for replay and projection): a total order consistent with causality, defined by Kahn's algorithm over edges `prev` and `deps`, picking among ready events the minimum by `(hlc.wall, hlc.ctr, deviceId, eventId)`. It is a pure function of the event set.
- **Late arrivals**: a newly merged event may sort before already-projected events. The projector rewinds to the latest projection checkpoint at or before the insertion point and re-folds. Projections that are commutative (set unions, max registers) skip rewind. Rewinds never trigger side effects (INV-9).

## 3. Events versus state

- **Commands** are requests. They are validated, authorized against the local causal view, then produce zero or more events.
- **Events** are past-tense facts: `task.assigned`, `approval.granted`, `workflow.step.completed`.
- **Projectors** are pure deterministic folds `(state, event) -> state`. They may not read the clock, random numbers, the network or other projections that are not yet at the same linearization position.
- **Two kinds of checkpoint** (design review C-03):
  - *Projection checkpoints* (local, unsigned, disposable): every N events (default 1,000) or T minutes the projector stores `(linearization position, state hash, serialized state)`. Positional, and invalidated by late events that sort earlier (the projector rewinds to the latest checkpoint before the insertion point).
  - *Evidence checkpoints* (`checkpoint.signed` ledger events, cross-signed opportunistically by peers): commit to the Merkle root of the sorted event ids in the **causal cut**, meaning `closure(frontier heads)`. A causal cut is stable under late arrivals because it is defined by reachability, not by position in the linearization.
  Neither kind deletes events. They enable projection recovery and compact proofs.

## 4. Conflict resolution rules (no consensus)

Conflicts are resolved by rule, not by coordination (ADR 0004). Each entity type declares its rule in its spec.

> **Amended by ADR 0021 (2026-11-14).** The implemented kernel linearizes by `(lamport, deviceId, eventId)` instead of HLC (§2). The task-assignment rule below ("last in total order") is superseded by multi-value registers with an explicit conflict. Safety-sensitive values resolve conservatively. The implemented rules are listed in `docs/api/events-catalog.md` §"Ghost Kernel v1".

| Situation | Rule |
| --- | --- |
| Two devices assign a task concurrently | Both `task.assigned` events are kept. Projection picks winner by linearization order (last in total order). Loser's assignee gets a `conflict` marker in the read model and a UI notice. Both facts remain in the audit trail |
| Two devices change task status concurrently | Task status is a state machine. Transition validity is checked at projection time against the projected state at that linearization position. Invalid transitions are recorded as `rejected_transition` in the read model (event stays in ledger) |
| Concurrent grant and revoke of the same capability | Deny-overrides: revoke wins (ADR 0007) |
| Inventory-style counters | Modeled as PN-counter style *deltas* (`stock.adjusted` with signed delta), never as set-to-value. Negative totals are allowed and flagged |
| Concurrent workflow instance takeover | Higher `epoch` wins. Equal epochs: lower deviceId wins. The loser's effects are flagged `duplicate-risk` (see 08-workflows.md) |
| Concurrent edits of an Automerge document | Automerge semantics (per-key last-writer-wins by Lamport/actor order, list/text interleaving per Automerge) |
| Event from a forked chain (equivocation) | Both branches stored. The device is placed in `QUARANTINED` pending admin review. Events on the branch not observed before detection are `SUSPECT` |

## 5. CRDT boundary rules

1. A document is created by a ledger event `doc.created {docId, kind, owner, aclRef}`. Its ACL is evaluated from ledger authority state, **not** from anything inside the document.
2. Document content is changed only through signed change envelopes (ADR 0005). Raw Automerge sync messages from peers are never applied unless every change in them has a valid envelope and passes authorization.
3. Anything in a document that later needs audit (for example "checklist item completed by Maria at 14:02") is **also** emitted as a ledger event by the application layer. The document holds the text, the ledger holds the fact.
4. A document must not embed references that change authority (for example, a role list or an approval flag). Linters in the SDK reject schemas with fields named `status`, `approved`, `role`, `owner` in Automerge-backed types (convention check, task K-12).
5. `doc.checkpointed {docId, heads, changeCount, stateHash}` events provide signed points in time for TimeMachine and for evidence packs. They are emitted on a schedule and on explicit publish.
6. Document deletion is a ledger event (`doc.archived`). Content remains until a retention policy shreds it.

## 6. What happens at each boundary on sync

```mermaid
sequenceDiagram
  participant A as Node A
  participant B as Node B
  A->>B: HEADS (ledger chain heads, doc heads, blob wants)
  B->>A: HEADS
  A->>B: EVENTS (missing ranges, with sigs)
  B->>B: verify sig, chain, deps, authz → store or buffer as PENDING
  A->>B: DOC_SYNC (automerge sync msg + change envelopes)
  B->>B: verify each envelope + doc ACL → applyChanges
  B->>A: ACK (new heads)
  B->>B: projectors consume newly VALID events, rewind if needed
```

## 7. Telemetry boundary

Telemetry (sensor readings, node metrics) is high-rate, loss-tolerant and not a "fact needing signatures". It is stored in a local append-only time-bucketed table. TwinForge rules turn telemetry into **ledger events at human-relevant granularity**: `twin.alert.raised`, `twin.state.changed`, `twin.reading.summarized` (periodic min/max/avg digests). Replay of raw telemetry is limited to the retention window and is labeled accordingly (see 12-limitations.md).
