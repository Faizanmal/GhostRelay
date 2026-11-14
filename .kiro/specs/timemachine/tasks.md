# Implementation Plan: TimeMachine

- [ ] TM-01 [M] Causal cut computation + PBT (P-REPL-4). needs TV-06. _Requirements: R1_
- [ ] TM-02 [M] Read-only fork with write-rejecting storage and effect tripwire. needs K-05. _Requirements: R2, R3_
- [ ] TM-03 [M] Stepper with checkpoint use; determinism and snapshot equivalence PBT. needs TM-02. _Requirements: R2_
- [ ] TM-04 [S] Overrides and what-if scenarios (twin focus). needs TM-02, TF-06. _Requirements: R3_
- [ ] TM-05 [S] Diff engine + evidence export. needs TM-03, TV-13. _Requirements: R4_
- [ ] TM-06 [S] Authority-aware view and SUSPECT highlighting. needs TM-03, TV-07. _Requirements: R5_
- [ ] TM-07 [M] Session record event + API. needs TM-02, K-11. _Requirements: R6_
- [ ] TM-08 [S] Timeline UI (scrubber, incident replay). needs TM-07, CC-02. _Requirements: R1, R2_
- [ ] TM-09 [C] Counterfactual agent run sandbox (EXPERIMENTAL). needs GM-07. _Requirements: R3_
