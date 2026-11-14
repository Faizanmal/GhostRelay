# Implementation Plan: TrustVault

- [ ] TV-01 [M] `packages/crypto` wrappers + known-answer tests (RFC 8032, SHA-256, RFC 8785). needs F-05. _Requirements: R1_
- [ ] TV-02 [M] Event header/payload Zod schemas, safe-integer rule, JCS canonicalization property tests. needs TV-01. _Requirements: R1_
- [ ] TV-03 [M] Storage migrations for ledger tables and triggers. needs F-05 (S-01). _Requirements: R1, R2_
- [ ] TV-04 [M] Event factory (HLC, deps frontier, sign) with sequence-allocation transaction + crash test. needs TV-02, TV-03. _Requirements: R1_
- [ ] TV-05 [M] Verifier pipeline + chain manager + equivocation handling. needs TV-04. _Requirements: R1, R2_
- [ ] TV-06 [M] Linearizer + reference model + P-CONV-1 and P-REPL-1 tests. needs TV-05. _Requirements: R2_
- [ ] TV-07 [M] Authority state fold + `AuthCausal` + `Suspicion` + reference evaluator + PBT. needs TV-05. _Requirements: R4_
- [ ] TV-08 [M] Enrollment (genesis, enroll, activate, lease renew) library + CLI commands + SAS. needs TV-07. _Requirements: R3_
- [ ] TV-09 [M] Attestation (`attest`) creation/verification, approval validity rules. needs TV-07. _Requirements: R4_
- [ ] TV-10 [M] Key store: encrypted keyfile implementation; log-redaction tests. needs TV-01. _Requirements: R3_
- [ ] TV-11 [M] Doc-change envelopes (sign/verify, authDeps). needs TV-07. _Requirements: R5_
- [ ] TV-12 [S] Merkle tree + checkpoints + inclusion proofs (spike S-04 first). needs TV-06. _Requirements: R6_
- [ ] TV-13 [S] Evidence pack builder + offline verifier in CLI. needs TV-12. _Requirements: R6_
- [ ] TV-14 [S] Shredding path and `data.shredded` handling. needs TV-05. _Requirements: R7_
- [ ] TV-15 [M] Benchmarks (append, verify, authority fold) saved with hardware. needs TV-07. _Requirements: R1_
- [ ] TV-16 [M] Gate 1 evidence: G1-3..G1-9. needs TV-01..TV-13. _Requirements: all_
