# ADR 0003 — Signed per-device hash-chained causal ledger

Status: Accepted (2026-11-14)

## Context
We need an immutable signed event log usable offline with many writers and no coordinator. A single global chain requires consensus (rejected, ADR 0004). Per-device logs with cross-references are well understood (Secure Scuttlebutt feeds, Kleppmann's Byzantine eventual consistency work referenced by the Automerge team).

## Decision
- Each device owns an append-only chain: `seq`, `prev` hash. Events carry `deps` (frontier of other chains observed) forming a DAG.
- `id = SHA-256(JCS(header))`, signature over a domain-separated id. Payload committed by `payloadHash` and stored beside the header.
- The ledger is a grow-only set. Merge is union.
- Deterministic linearization: Kahn topological order with tie-break `(hlc.wall, hlc.ctr, deviceId, eventId)`.
- Equivocation (two events same device/seq) is detectable and recorded as evidence. The device is quarantined.
- Evidence checkpoints commit to causal cuts (Merkle root), not linearization prefixes.
- Merkle construction follows RFC 6962 style with test vectors (spike S-04 decides vetted library vs minimal implementation).

## Alternatives
- Blockchain/global chain: needs consensus, unsuitable for offline.
- Plain Lamport-ordered log without hash chains: no tamper evidence.
- Git as the ledger: no per-event authorization semantics, awkward at high event rates.

## Consequences
No global sequence numbers. Projections must handle late arrivals (rewind). `deps` size grows with node count (summarization via checkpoints). Light nodes need all headers (design review C-07).

## Validation
Properties P-CONV-1/3, P-TAMP-1..4, P-REPL-1..4. Reference model comparison in sim.
