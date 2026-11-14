# Implementation Plan: Blackout Labs

- [ ] BL-01 [M] Experiment definition schema, validation, events. needs K-10. _Requirements: R1, R4_
- [ ] BL-02 [M] Lab-mode gate and T3 approval path for non-lab nodes; ST-LAB-1 tests. needs TV-09, BL-01. _Requirements: R1_
- [ ] BL-03 [M] Fault adapters on transport and clock ports; in-flight-only corruption. needs RN-02. _Requirements: R2_
- [ ] BL-04 [M] Runner with watchdog, abort, restoration verification. needs BL-03. _Requirements: R1_
- [ ] BL-05 [M] Assertions library (convergence, event-set equality, authz, approval hold, SUSPECT). needs SIM-05. _Requirements: R3_
- [ ] BL-06 [M] Report generator from recorded results only. needs BL-04, BL-05. _Requirements: R3, R4_
- [ ] BL-07 [M] Scenario library (7 scenarios) in sim and rig. needs BL-04, RN-14. _Requirements: R5_
- [ ] BL-08 [S] Inference-down and twin sensor-loss faults. needs ER-05, TF-03. _Requirements: R2_
- [ ] BL-09 [M] Lab UI: banner, abort, state view. needs BL-04, CC-02. _Requirements: R6_
- [ ] BL-10 [C] Linux tc/netem adapter (EXPERIMENTAL). needs BL-04. _Requirements: R2_
