# Requirements: RelayNet

## Introduction
Transport-independent synchronization of ledger events, Automerge documents and blobs, plus sealed bundles. Architecture: `docs/architecture/04`, `docs/api/relaynet-protocol.md`, ADR 0010.

## Requirements

### R1 Authenticated sessions
1. WHEN two nodes connect, THE handshake SHALL authenticate both device keys over the transcript with channel binding and SHALL verify org membership.
2. IF authentication fails, THEN THE session SHALL close with a coarse error code and no further frames SHALL be processed.
3. THE protocol SHALL reject unsupported versions with an actionable message.

### R2 Ledger reconciliation
1. THE sync SHALL exchange per-device chain heads and request missing ranges, and SHALL apply the validation pipeline of `docs/architecture/04` §4.1 to every event.
2. WHEN chain forks are observed, THE node SHALL record equivocation evidence.
3. WHEN all faults heal, THE nodes SHALL converge to equal event sets (P-CONV-1, P-CONV-4).
4. Re-delivery, duplication and reordering of frames SHALL not change final state (P-IDEM-2).

### R3 Document sync
1. THE system SHALL only pass remote Automerge changes to the document engine after envelope verification and authorization (P-AUTHZ-5).
2. IF any change in a sync message is invalid, THEN THE whole message SHALL be rejected, the peer's violation counter incremented, and an `invalid-change` error sent.

### R4 Blob sync
1. WHEN a blob is wanted, THE sync SHALL fetch chunks and SHALL verify the SHA-256 on completion, discarding on mismatch.

### R5 Bundles
1. THE system SHALL export and import sealed bundles. Importing the same bundle repeatedly in any order SHALL leave state unchanged after the first import (P-IDEM-3).

### R6 Resource protection
1. THE system SHALL enforce frame, batch, header, payload, pending-buffer and verification-budget limits before expensive work, and disconnect peers after repeated violations (ST-NET-3/5).
2. THE system SHALL apply exponential backoff with jitter on reconnect.

### R7 Scope
1. THE system SHALL send all headers to every authenticated org device and payloads only where the peer's capabilities allow, and SHALL respond `scope-denied` otherwise.

### R8 Fault injection and observability
1. THE transport layer SHALL expose a `FaultInjectingTransport` decorator controllable by Blackout Labs and the sim harness.
2. THE system SHALL expose per-peer lag, state, violations and skew estimates.
