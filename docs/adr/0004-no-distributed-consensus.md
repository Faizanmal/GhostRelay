# ADR 0004 — No distributed consensus in v1

Status: Accepted (2026-11-14)

## Context
Mandatory instruction 4 requires using established libraries rather than reinventing distributed consensus. The product mission requires continued operation in every partition.

## Decision
GhostRelay v1 provides **no** linearizable operations and runs no consensus protocol (Raft, Paxos). It is an AP system with eventual consistency. Conflicts are resolved by CRDT semantics or by deterministic rules recorded in the ledger (`docs/architecture/02` §4). Uniqueness-critical operations are modeled as reservations with explicit compensation and human conflict resolution. If a later feature demands strong consistency (for example a global counter that must never be exceeded), an established implementation must be adopted and isolated to that feature, with an ADR amendment. Hand-written consensus is prohibited.

## Alternatives
- Embed a Raft library per site for site-local linearizable operations: viable later for "site authority" features. Adds operational complexity and fails in minority partitions, which contradicts the mission for those operations.
- Quorum approvals (M-of-N signatures) are *not* consensus. They are used for T3 actions and are allowed.

## Consequences
Explicit limitations L-NP-1/2. Workflow semantics use owner/epoch/fencing instead of locks. UX must surface conflicts honestly.

## Validation
Design review C-09, C-10. Simulation oracles check convergence, not linearizability.
