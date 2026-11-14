# Implementation Plan: FlowEngine

- [ ] FE-01 [M] Graph schema, analyzer, definition publish command. needs K-10. _Requirements: R1_
- [ ] FE-02 [M] Expression evaluator (after S-05) with budget, fuzz tests. needs S-05. _Requirements: R1_
- [ ] FE-03 [M] Pure interpreter + PBT determinism and terminal absorption. needs FE-01, FE-02. _Requirements: R2_
- [ ] FE-04 [M] Instance projector + trigger matching + instanceKey dedupe. needs FE-03, K-05. _Requirements: R2_
- [ ] FE-05 [M] Executor on outbox: claim, idempotency key, retries, write-ahead for non-idempotent. needs FE-04, K-07. _Requirements: R3_
- [ ] FE-06 [M] Approval integration (request, wait, params-hash binding, expiry). needs FE-05, TV-09. _Requirements: R2, R3_
- [ ] FE-07 [S] Compensation (saga) execution. needs FE-05. _Requirements: R3_
- [ ] FE-08 [M] Timers and waits with `T_ref` condition. needs K-13. _Requirements: R4_
- [ ] FE-09 [S] Takeover + epoch fencing + duplicate-risk flagging (sim scenarios). needs FE-05, SIM-10. _Requirements: R5_
- [ ] FE-10 [M] SUSPECT-input handling and replay-safety spy tests. needs FE-05. _Requirements: R6, R7_
- [ ] FE-11 [M] Action registry with built-ins. needs FE-05. _Requirements: R9_
- [ ] FE-12 [M] Crash-injection suite (P-WF-6). needs FE-05, SIM-07. _Requirements: R3_
- [ ] FE-13 [M] Designer UI + live analyzer + draft doc. needs FE-01, CC-02. _Requirements: R8_
- [ ] FE-14 [M] API routes, Playwright approval journey. needs FE-06, FE-13. _Requirements: R2, R8_
