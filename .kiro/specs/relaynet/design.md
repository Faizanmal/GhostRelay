# Design: RelayNet

## Structure
`packages/relaynet`: `frames/` (Zod schemas, codec), `handshake/`, `session/` (symmetric state machine), `ledger-sync/`, `doc-sync/`, `blob-sync/`, `bundle/`, `transports/` (`ws`, `tcp-tls`, `memory`, `file`), `fault/`, `discovery/`.

## Libraries
`ws` (WebSocket) and `node:tls` (validated at scaffold time; `ws` version to be checked then). Crypto from `@ghostrelay/crypto`. Discovery via mDNS only after S-06.

## Session state machine and sequence
See `docs/architecture/04` §4 and `docs/api/relaynet-protocol.md` §2. Implementation is a pure state machine `step(state, input) -> {state, outputs}` so it can be driven by sim without I/O.

## Ledger sync algorithm
Per-chain range requests, bounded windows, pending buffer with eviction, re-evaluation on arrival of missing deps in the same transaction (bounded work).

## Doc sync
Automerge sync state per `(peer, doc)` kept in memory and persisted optionally. Pre-check wrapper per ADR 0005. Fallback path (heads + changes) designed behind the same interface.

## Backpressure and limits
Token buckets for verification budget, `maxInFlight` windows, byte quotas per peer. Violations decay over time.

## Bundles
Format in protocol doc §5. Streaming encode/decode to avoid loading entire bundles in memory.

## Security
Threat IDs T-S2, T-S3, T-D1, T-D2, T-I2, T-I3. Required tests: frame fuzz ≥ 100k cases, handshake replay, wrong-org, revoked peer, rate limit, scope denial.

## Failure behavior
Transport errors never corrupt state (all state changes happen after validation in a local transaction). Partial batches: events applied individually with atomic per-event semantics.

## Dependencies
needs TV-05, K-04, K-08, SIM-02. Blocks FO sync paths, BL.
