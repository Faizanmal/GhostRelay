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
- [x] TV-10 [M] Key store: encrypted keyfile implementation; log-redaction tests. (2026-11-18: `keys.ts`, `keys.test.ts`; OS keystore not done) needs TV-01. _Requirements: R3_
- [ ] TV-11 [M] Doc-change envelopes (sign/verify, authDeps). needs TV-07. _Requirements: R5_
- [x] TV-12 [S] Merkle tree + checkpoints + inclusion proofs (spike S-04 first). (2026-11-18: `merkle.ts`, `audit.ts`, CT vectors, S-04 resolved in ADR 0026) needs TV-06. _Requirements: R6_
- [x] TV-13 [S] Evidence pack builder + offline verifier in CLI. (2026-11-18: `package.ts`, `verify.ts`, `cli-core.ts`, `/verify` page) needs TV-12. _Requirements: R6_
- [ ] TV-14 [S] Shredding path and `data.shredded` handling. needs TV-05. _Requirements: R7_
- [ ] TV-15 [M] Benchmarks (append, verify, authority fold) saved with hardware. needs TV-07. _Requirements: R1_
- [ ] TV-16 [M] Gate 1 evidence: G1-3..G1-9. needs TV-01..TV-13. _Requirements: all_

## Added 2026-11-18 (ADR 0026)
Note: envelope signing, chains, equivocation and AuthCausal (TV-02..TV-07, TV-11) were implemented in `packages/kernel` (design review C-30); their boxes stay open here until the Gate 1 evidence (TV-16) maps each one to kernel tests.
- [x] TV-17 [M] Content-addressed evidence store with verified reads and audit (memory and file backends). _Requirements: R9_
- [x] TV-18 [M] Evidence manifests, packages with trust chain and revocation witness paths, `recordManifest`. _Requirements: R6, R9_
- [x] TV-19 [M] Independent verifier with four states, pinned anchors, checkpoint inclusion; CLI and browser page. _Requirements: R8_
- [x] TV-20 [M] Encrypted bundles (scrypt passphrase, X25519 recipient), limits, workspace binding, bit-flip property test. _Requirements: R10_
- [x] TV-21 [M] Chain-of-custody events and break detection. _Requirements: R11_
- [x] TV-22 [M] Key rotation certificate, `rotateDeviceKey`, `replaceDevice`, device inspection, revocation reconciliation. _Requirements: R12_
- [x] TV-23 [M] Security alert detection, deterministic ids, acknowledgement. _Requirements: R13_
- [x] TV-24 [M] Threat model §4.8, crypto spec, key lifecycle doc, dependency and secret scans. _Requirements: all_
- [ ] TV-25 [S] Command Center screens for device trust, rotation and alerts. needs TV-22, TV-23
- [ ] TV-26 [S] Scheduled checkpoint exchange between peers and trusted-checkpoint pinning. needs TV-12
- [ ] TV-27 [S] Hardware-backed `Signer` (TPM, Secure Enclave, security key). See `docs/blockers.md`