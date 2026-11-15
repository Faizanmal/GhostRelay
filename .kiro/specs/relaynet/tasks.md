# Implementation Plan: RelayNet

- [ ] RN-01 [M] Frame schemas, codec, limits, fuzz tests. needs F-05. _Requirements: R1, R6_
- [ ] RN-02 [M] Memory transport + `FaultInjectingTransport`. needs RN-01, SIM-02. _Requirements: R8_
- [ ] RN-03 [M] Handshake and peer authentication (replay/wrong-org/revoked tests). needs TV-07, RN-01. _Requirements: R1_
- [ ] RN-04 [M] Session state machine (pure) + sim integration. needs RN-03. _Requirements: R2_
- [ ] RN-05 [M] Ledger sync: heads, range requests, pending buffer, equivocation recording. needs RN-04, K-05. _Requirements: R2_
- [ ] RN-06 [M] Convergence sim suite (≥ 500 seeds) and idempotency PBT. needs RN-05, SIM-05. _Requirements: R2_
- [ ] RN-07 [M] Doc sync with verification wrapper (after S-02) + fallback. needs RN-05, K-08. _Requirements: R3_
- [ ] RN-08 [S] ‖ Blob sync (want-list, chunking, hash verify). needs RN-04, K-09. _Requirements: R4_
- [ ] RN-09 [M] ‖ WebSocket/TLS transport and LAN peer config. needs RN-04. _Requirements: R1_
- [ ] RN-10 [S] ‖ Bundle export/import (sealed). needs RN-05. _Requirements: R5_
- [ ] RN-11 [M] ‖ Resource limits, rate limiting, violation handling, fuzz suite. needs RN-04. _Requirements: R6_
- [ ] RN-12 [S] ‖ Scope enforcement for light nodes (headers all, payload scoped). needs RN-05, TV-07. _Requirements: R7_
- [ ] RN-13 [C] mDNS discovery after S-06. needs RN-09. _Requirements: R1_
- [ ] RN-14 [M] Multi-process rig (3 `ghostd`) partition/heal script with saved output (G2-5). needs RN-09, K-11. _Requirements: R2_
- [ ] RN-15 [S] Peer status API and metrics. needs RN-04, K-14. _Requirements: R8_

## Implementation status (2026-11-14, ADR 0022, `packages/relaynet`)

- [x] RN-01 Frames, codec, size limits, fuzz test (pre-auth junk closes the session; 60 runs).
- [x] RN-02 Loopback network with seeded drop, duplicate, reorder and corrupt faults, plus partitions.
- [x] RN-03 Handshake: MITM key swap, strangers, other workspace, removed device, quarantine.
- [x] RN-04 Session state machine. It is driven by an async message queue, not the pure `step()` function from the design; the property tests drive it through the loopback network instead of SIM.
- [x] RN-05 Ledger sync: frontier exchange instead of per-chain ranges, batches, ACK, retries, WANT by id. Equivocation evidence comes from the kernel.
- [x] RN-06 Convergence property: 4 replicas, 20 runs per test execution (not the 500 seeds of the plan), idempotent redelivery.
- [ ] RN-07 Document (Automerge) sync over RelayNet. Not implemented.
- [x] RN-08 Blob sync (2026-11-14): `BLOB_WANT` for files referenced by `evidence.attached` events, chunks sized to the peer's frame limit, SHA-256 verified on completion, `BLOB_ACK`, retry of lost or stale transfers, memory/IndexedDB/file stores, edge-node store-and-forward. Bundles and QR still carry events only. While integrating it, two earlier bugs were fixed: C-29 (sealed frames above 8192 base64 characters failed) and C-32 (local events never marked shared).
- [x] RN-09 WebSocket transport (browser and Node), edge node with ws server. TLS is left to a terminating proxy.
- [x] RN-10 Encrypted bundles (key code or passphrase), double import, corruption and bomb tests.
- [x] RN-11 Limits: frame, batch, WANT, proof, in-flight, handshake and idle timeouts, violation quarantine, decompression caps.
- [ ] RN-12 Scope enforcement for light nodes. Not implemented (all members receive all events).
- [x] RN-13 LAN discovery by UDP multicast beacon instead of mDNS (S-06 not run). Node only.
- [~] RN-14 Multi-process rig: edge node restart with browsers (e2e) and with Node clients (vitest). Three separate `ghostd` processes were not run.
- [x] RN-15 Peer status: `SyncNode.status()`, edge `/status`, Command Center field dashboard.
- [x] RN-16 WebRTC data channel with manual offer/answer codes (no STUN/TURN); QR single and animated transfer.
