# Implementation Plan: Blackout Labs

- [x] BL-01 [M] Experiment definition schema, validation, events. (2026-12-03: schema and validation done; run events are not yet written to the ledger.) needs K-10. _Requirements: R1, R4_
- [ ] BL-02 [M] Lab-mode gate and T3 approval path for non-lab nodes; ST-LAB-1 tests. needs TV-09, BL-01. _Requirements: R1_
- [x] BL-03 [M] Fault adapters on transport and clock ports; in-flight-only corruption. (2026-12-03: transport adapter `lab/link.ts` done and tested; clock port adapter not done.) needs RN-02. _Requirements: R2_
- [x] BL-04 [M] Runner with watchdog, abort, restoration verification. (2026-12-03: watchdog removes faults; restore verifies with a convergence probe.) needs BL-03. _Requirements: R1_
- [x] BL-05 [M] Assertions library (convergence, event-set equality, authz, approval hold, SUSPECT). (2026-12-03: convergence and event-set equality exercised on real nodes; authz, approval and SUSPECT assertions are unit-tested only.) needs SIM-05. _Requirements: R3_
- [x] BL-06 [M] Report generator from recorded results only. needs BL-04, BL-05. _Requirements: R3, R4_
- [ ] BL-07 [M] Scenario library (7 scenarios) in sim and rig. (2026-12-03: 7 definitions; 3 network scenarios run end to end in the in-browser lab; rig not built.) needs BL-04, RN-14. _Requirements: R5_
- [ ] BL-08 [S] Inference-down and twin sensor-loss faults. needs ER-05, TF-03. _Requirements: R2_
- [x] BL-09 [M] Lab UI: banner, abort, state view. (2026-12-03: `/lab`, e2e `lab.spec.ts`.) needs BL-04, CC-02. _Requirements: R6_
- [ ] BL-10 [C] Linux tc/netem adapter (EXPERIMENTAL). needs BL-04. _Requirements: R2_
