# Implementation Plan: Ghost SDK

- [ ] SDK-01 [M] Manifest schema, hashing, install event, uninstall event. needs K-10, TV-09. _Requirements: R1_
- [ ] SDK-02 [M] Builders for events, projectors, tools, effects, routes. needs SDK-01. _Requirements: R2_
- [ ] SDK-03 [M] Worker-thread host with restricted facade and message validation. needs SDK-02. _Requirements: R3_
- [ ] SDK-04 [M] Permission matrix and resource limit tests (ST-SDK-1). needs SDK-03. _Requirements: R1, R3_
- [ ] SDK-05 [S] Example plug-in (`hello-twin-sensor`) and sim-based test harness. needs SDK-03, TF-02. _Requirements: R2_
- [ ] SDK-06 [S] API versioning and compatibility checks. needs SDK-01. _Requirements: R4_
- [ ] SDK-07 [S] Generated docs `docs/api/sdk.md`, tutorial verified from clean checkout. needs SDK-05. _Requirements: R5_
