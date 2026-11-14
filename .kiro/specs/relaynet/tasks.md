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
