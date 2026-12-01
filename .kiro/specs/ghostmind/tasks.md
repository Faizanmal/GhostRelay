# Implementation Plan: GhostMind

- [x] GM-01 [M] Agent principal enrollment (kind `agent`) and capability profile; P-AUTHZ-4/9 tests. needs TV-09. _Requirements: R1_
- [x] GM-02 [M] Tool registry, typed schemas, tiers, taint tracking, fail-closed. needs K-07. _Requirements: R2_
- [x] GM-03 [M] Run lifecycle events and projections, budgets. needs K-05. _Requirements: R3_
- [x] GM-04 [M] Fake model harness (scripted adversarial outputs) for tier-enforcement tests. needs GM-02. _Requirements: R1, R4_
- [x] GM-05 [M] Context builder with provenance delimiters and citations. needs KH-04. _Requirements: R4_
- [x] GM-06 [M] Sentinel agent (no LLM). needs TF-05. _Requirements: R5, R6_
- [x] GM-07 [M] LLM agent loop (Investigator first) using Inference port. needs ER-03, GM-02. _Requirements: R3, R6_
- [ ] GM-08 [S] Triage, Planner, Scribe, Comms agents. needs GM-07. _Requirements: R6_
- [x] GM-09 [M] Proposals + approval integration, taint display data in approval requests. needs GM-02, FE-06. _Requirements: R7_
- [x] GM-10 [M] Degradation ladder + UI labels. needs GM-07. _Requirements: R5_
- [ ] GM-11 [M] Injection corpus and ST-AI tests. needs GM-04. _Requirements: R4_
- [ ] GM-12 [S] Eval harness + recorded runs. needs GM-07, KH-04. _Requirements: R6_
- [ ] GM-13 [S] MCP server (read-only tools) and external client wrapper. needs GM-02. _Requirements: R8_
- [x] GM-14 [M] Agent run API + UI panel. needs GM-03, CC-02. _Requirements: R3, R7_

## Status notes (2026-11-19, ADR 0027)
- GM-01: role-based (exclusive kernel role `agent`) instead of capability strings (C-46). Tests: `agent-role.test.ts`, `failures.test.ts`.
- GM-05: provenance-tagged data blocks with citations; no Knowledge Hub yet.
- GM-07: providers are called directly (OpenAI-compatible, Anthropic); the Edge Runtime inference port and model digests do not exist yet (C-47).
- GM-08 (open): roster replaced by Sentinel, Archivist, Investigator, Forecaster, Strategist, Coordinator, Guardian (C-45). Comms is not implemented.
- GM-11 (open, partial): one injection scenario with an obedient model plus a 1000-run delimiter property; a full injection corpus is not built.
- GM-12, GM-13: not started.
- [x] GM-15 [M] LangGraph graph, durable checkpoints, resume after interruption, approval breakpoint. _Requirements: R9_
- [x] GM-16 [M] Providers with policy gating and fallback. _Requirements: R10_
- [x] GM-17 [M] Grounded findings and rejection records. _Requirements: R11_
- [x] GM-18 [M] Deterministic authorization and execution re-checks. _Requirements: R12_
- [x] GM-19 [M] Monitoring UI and the equipment incident journey (Playwright). _Requirements: R13, R14_
- [ ] GM-20 [S] Node host (keys from the environment, guard against `LANGSMITH_TRACING`). _Requirements: R10_