# Implementation Plan: Simulation Harness

- [ ] SIM-01 [M] `VirtualClock`, seeded `Rng` (pure-rand via fast-check), scheduler. needs F-05. _Requirements: R1_
- [ ] SIM-02 [M] ‖ `VirtualNetwork` with fault policies and per-link queues. needs SIM-01. _Requirements: R2_
- [ ] SIM-03 [M] `SimNode` wiring against ports (stubs until kernel exists, replaced as packages land). needs SIM-01, K-02. _Requirements: R1_
- [ ] SIM-04 [M] ‖ Scenario DSL + JSON serialization + shrinking support. needs SIM-01. _Requirements: R1, R4_
- [ ] SIM-05 [M] Oracles: set equality, `lin` equality, state-hash equality; reference models hookup. needs TV-06, K-05. _Requirements: R3_
- [ ] SIM-06 [M] ‖ Generators for events, authority histories, doc changes. needs TV-04. _Requirements: R4_
- [ ] SIM-07 [S] ‖ Crash injection adapter around Storage port. needs K-02. _Requirements: R2_
- [ ] SIM-08 [M] Mutation self-tests (broken merge, skipped dedupe, skipped sig check) must be caught. needs SIM-05. _Requirements: R3_
- [ ] SIM-09 [M] Regression fixture store and CI integration (50 seeds PR, 500 nightly). needs SIM-05, F-06. _Requirements: R4, R5_
- [ ] SIM-10 [S] Workflow and projector oracles. needs FE-04. _Requirements: R3_
