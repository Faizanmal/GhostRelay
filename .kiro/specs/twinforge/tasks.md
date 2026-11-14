# Implementation Plan: TwinForge

- [ ] TF-01 [M] Kind/entity/relationship/rule event schemas, commands, projectors. needs K-10. _Requirements: R1_
- [ ] TF-02 [M] Telemetry table, ingest API with mandatory `simulated`, limits. needs K-11. _Requirements: R2_
- [ ] TF-03 [M] Seeded simulator and fault injection (labeled SIMULATED). needs TF-02. _Requirements: R2_
- [ ] TF-04 [M] Rule evaluation with windows/hysteresis, alert events, dedup. needs TF-02, S-05. _Requirements: R3_
- [ ] TF-05 [M] State derivation projector incl. staleness and assertions. needs TF-04. _Requirements: R3_
- [ ] TF-06 [M] ‖ Impact analysis + SPOF + reference BFS PBT. needs TF-01. _Requirements: R4_
- [ ] TF-07 [S] ‖ Digest and retention jobs. needs TF-02. _Requirements: R2_
- [ ] TF-08 [S] Scenario engine on forked projection (with TM). needs TM-02, TF-06. _Requirements: R5_
- [ ] TF-09 [M] API routes + provenance-label contract test (P-SYS-4). needs TF-05. _Requirements: R2, R6_
- [ ] TF-10 [M] Canvas UI, list alternative, layout doc. needs TF-09, CC-02. _Requirements: R6_
- [ ] TF-11 [C] HTTP/file adapters (EXPERIMENTAL). MQTT after library validation. needs TF-02. _Requirements: R2_
