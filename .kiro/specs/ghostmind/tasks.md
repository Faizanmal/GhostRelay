# Implementation Plan: GhostMind

- [ ] GM-01 [M] Agent principal enrollment (kind `agent`) and capability profile; P-AUTHZ-4/9 tests. needs TV-09. _Requirements: R1_
- [ ] GM-02 [M] Tool registry, typed schemas, tiers, taint tracking, fail-closed. needs K-07. _Requirements: R2_
- [ ] GM-03 [M] Run lifecycle events and projections, budgets. needs K-05. _Requirements: R3_
- [ ] GM-04 [M] Fake model harness (scripted adversarial outputs) for tier-enforcement tests. needs GM-02. _Requirements: R1, R4_
- [ ] GM-05 [M] Context builder with provenance delimiters and citations. needs KH-04. _Requirements: R4_
- [ ] GM-06 [M] Sentinel agent (no LLM). needs TF-05. _Requirements: R5, R6_
- [ ] GM-07 [M] LLM agent loop (Investigator first) using Inference port. needs ER-03, GM-02. _Requirements: R3, R6_
- [ ] GM-08 [S] Triage, Planner, Scribe, Comms agents. needs GM-07. _Requirements: R6_
- [ ] GM-09 [M] Proposals + approval integration, taint display data in approval requests. needs GM-02, FE-06. _Requirements: R7_
- [ ] GM-10 [M] Degradation ladder + UI labels. needs GM-07. _Requirements: R5_
- [ ] GM-11 [M] Injection corpus and ST-AI tests. needs GM-04. _Requirements: R4_
- [ ] GM-12 [S] Eval harness + recorded runs. needs GM-07, KH-04. _Requirements: R6_
- [ ] GM-13 [S] MCP server (read-only tools) and external client wrapper. needs GM-02. _Requirements: R8_
- [ ] GM-14 [M] Agent run API + UI panel. needs GM-03, CC-02. _Requirements: R3, R7_
