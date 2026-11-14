# 13 — Formal Correctness Properties

Notation: `S` is a finite set of ledger events. `closure(S)` is S plus all events reachable via `prev`/`deps`. `valid(S)` means every event in S is VALID or SUSPECT after verification. `lin(S)` is the deterministic linearization (02-state-and-data-boundaries.md §2). `proj_p(S)` is the projection state of projector `p` after folding `lin(S)`. `H(x)` is the SHA-256 state hash of canonical serialization of `x`. `AuthCausal(e)` is the causal authorization verdict of `e` over `closure({e})`. `Suspicion(e, S)` is the monotone suspicion flag over the whole set (03 §3). `Auth(e, S)` denotes the pair.

Each property has an ID, a statement, the module owner, and the **test strategy** that must exist before the owning phase gate passes. A property is only "verified" when its test ran and the raw output is saved in `docs/test-reports/`.

## A. Convergence

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-CONV-1 | **Ledger set convergence.** For any nodes N1, N2 that have ingested the same set of valid events (in any order, with duplicates), their event sets are equal and `lin` outputs are identical. | PBT: generate event DAGs from several devices, shuffle delivery orders and duplicate, ingest into two stores, compare sets and `lin`. |
| P-CONV-2 | **Document convergence.** For any set of signed doc-change envelopes whose authorization verdict is VALID, two nodes applying them in any causal-respecting order reach equal Automerge heads and equal document state. | PBT with Automerge change generators across ≥3 actors, shuffle with buffering of changes whose deps are missing. |
| P-CONV-3 | **Projection determinism.** `H(proj_p(S))` depends only on `S` (not on arrival order, not on rewinds). | PBT + simulation oracle: deliver events in random order with late arrivals forcing rewinds, compare to single-shot fold. |
| P-CONV-4 | **Eventual delivery under healing.** If the network is eventually fully connected and fair, all nodes eventually hold the same event set. | Simulation: random partitions then heal, bounded steps, assert equality. |
| P-CONV-5 | **Conflict rule totality.** Every declared conflict class (02 §4) has a rule that yields exactly one winner for any pair of concurrent events. | Unit and PBT per projector. |

## B. Idempotency

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-IDEM-1 | `ingest(e)` applied twice equals applied once (storage state and projections). | PBT on ingest with duplicated inputs. |
| P-IDEM-2 | **Sync redelivery.** Replaying any sync frame sequence (duplication, reordering within window) does not change final state. | Simulation with duplicate/reorder faults. |
| P-IDEM-3 | **Bundle import** applied any number of times in any order produces the same state. | PBT. |
| P-IDEM-4 | **Effect keys.** For a given effect key, the executor is invoked with the same key on every retry, and the outbox never contains two rows for one key. | Integration + crash-injection PBT. |
| P-IDEM-5 | **Command retry.** A command carrying the same client idempotency key yields at most one ledger event. | API-level test. |

## C. Authorization

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-AUTHZ-1 | **Causal soundness.** If `Auth(e, S) = VALID` then there exist authority events in `closure({e})` that grant `e.actor` the required capability, in force at `T_ref(e)`, with no revocation in `closure({e})`. | PBT with random authority histories compared against a naive reference evaluator (executable specification). |
| P-AUTHZ-2 | **No effect from non-valid events.** Events with verdict INVALID, PENDING, or SUSPECT never change non-quarantine projections and never create effect intents. | Integration + PBT. |
| P-AUTHZ-3 | **Deny-overrides.** For any concurrent grant and revoke of the same capability and subject, `Auth` for later events in the union is as if only the revoke applied. | PBT over concurrent authority DAGs. |
| P-AUTHZ-4 | **Agent containment.** No event of type `approval.granted` signed by a non-human principal is ever VALID. No T2/T3 effect executes without a VALID `approval.granted` whose `paramsHash` equals the effect input hash and that is unexpired at `T_ref`. | PBT across agent/human principals and effect inputs. |
| P-AUTHZ-5 | **Doc-change gate.** `applyChanges` / `receiveSyncMessage` is never invoked with a change lacking a VALID envelope. | Spy-based test around the Automerge adapter with fuzzed envelopes. |
| P-AUTHZ-6 | **Separation of duties.** For T2+ approvals, the approving principal differs from the requesting principal. | Unit/PBT. |
| P-AUTHZ-7 | **Causal order independence.** `AuthCausal(e)` is the same for any ingestion order of `closure({e})`. | PBT. |
| P-AUTHZ-8 | **Suspicion monotone and order independent.** `Suspicion(e, S)` is identical for any ingestion order of S, and for S ⊆ S' it never goes from SUSPECT to clear without an `evidence.review.resolved` event in S'. | PBT over concurrent revocation histories. |
| P-AUTHZ-9 | **Attestation.** A T2+ event or any `approval.granted` without a valid human-device `attest` (or native human-device signature) is never VALID. A hub node cannot produce one. | Unit + PBT with forged/missing/expired attest values. |

## D. Tamper detection

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-TAMP-1 | **Modification.** For any stored or transmitted event, flipping any bit in header, signature, or payload (with payload present) causes `verifyEvent` to fail. | PBT bit-flip fuzz. |
| P-TAMP-2 | **Interior deletion.** Removing any event that has a successor in its device chain is detected by `verifyChain` (seq/prev gap). | PBT. |
| P-TAMP-3 | **Equivocation.** If two distinct events with the same `(device, seq)` are both ingested on any node (or across nodes after sync), an equivocation record is created and the device is quarantined. | Sim + unit. |
| P-TAMP-4 | **Checkpoint integrity.** A Merkle inclusion proof for event `e` against a signed checkpoint verifies iff `e` is in the covered set. | PBT on Merkle implementation (built on a vetted library or minimal, test-vectored construction). |
| P-TAMP-5 | **Doc change integrity.** Altering a stored Automerge change or its envelope is detected (hash mismatch or signature failure). | PBT. |
| P-TAMP-6 | **Model integrity.** An inference model file whose SHA-256 differs from its signed manifest is never loaded. | Integration. |

Known non-property (documented in L-NP-4): tail truncation of a device chain that was never observed by any peer is undetectable.

## E. Event replay

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-REPL-1 | **Deterministic replay.** Replaying `lin(S)` from empty state twice yields identical `H(proj)`. | PBT. |
| P-REPL-2 | **Replay is side-effect free.** During replay/rebuild/TimeMachine fork, the effect executor is never invoked and no ledger writes occur. | Spy test with executor mock that fails the test on call. |
| P-REPL-3 | **Snapshot equivalence.** `fold(snapshot(k), lin(S)[k+1..]) == fold(empty, lin(S))` for any checkpoint position `k`. | PBT with random k. |
| P-REPL-4 | **Point-in-time query.** `stateAt(e)` equals the fold over `lin` restricted to `closure({e})` (causal cut), for any e. | PBT. |
| P-REPL-5 | **Upcaster purity.** Upcasting a payload twice or applying upcasters in sequence yields the current schema deterministically. | Unit/PBT. |

## F. Workflow execution

| ID | Statement | Test strategy |
| --- | --- | --- |
| P-WF-1 | **Determinism.** Given a definition and an ordered event sequence, instance state is a function of those inputs only. | PBT with generated graphs and event streams. |
| P-WF-2 | **Local at-most-once concurrent execution.** For a given effect key, at most one executor invocation is in flight on a node at any time. | Concurrency PBT with injected scheduling. |
| P-WF-3 | **Approval gate.** No `action` node with risk ≥ T2 executes unless a VALID matching approval exists at execution time. | PBT mixing grant/deny/expiry/param-change. |
| P-WF-4 | **Terminal absorption.** Once an instance is `Completed`, `Failed` or `Cancelled`, no event changes its state or creates effects. | PBT. |
| P-WF-5 | **Compensation order.** Compensations run in reverse completion order and only for completed compensable steps. | PBT. |
| P-WF-6 | **Crash consistency.** Crash injection at every persistence boundary followed by restart yields a state reachable by a crash-free execution (modulo declared at-least-once retries). Non-idempotent steps with ambiguous crash move to `needs_human_resolution`, never auto-retry. | Crash-injection harness over storage port. |
| P-WF-7 | **Epoch fencing.** Step results from a lower epoch than the highest known epoch for the instance never change instance state. | PBT. |
| P-WF-8 | **Termination of expressions.** Expression evaluation always terminates within its step budget. | Fuzz. |

## G. Operational safety properties (system-level)

| ID | Statement |
| --- | --- |
| P-SYS-1 | Local reads/writes never block on the network (tested with all transports failing). |
| P-SYS-2 | A node never signs two different events with the same `(device, seq)` (key-use guard persisted before signing, tested with crash injection). |
| P-SYS-3 | Quarantined events never appear in read models. |
| P-SYS-4 | Simulated data is never presented without a `SIMULATED` marker (API contract test over all twin/telemetry endpoints). |

## H. Executable specification approach

For P-AUTHZ-1/7, P-CONV-*, P-REPL-*, a small **reference model** (naive, obviously correct, slow) lives in `packages/*/test/reference/` and is compared against the optimized implementation in PBT. This catches optimization-introduced divergence. Reference models are reviewed more strictly than the implementation.

Optional later: TLA+ or Alloy model of the sync/authority protocol (`EXPERIMENTAL`). Not required for gates. Not claimed unless produced.
