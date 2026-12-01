# GhostMind gate (ADR 0027)

Date: 2026-11-19 (UTC). Scope: the GhostMind request (seven agents on LangGraph, typed state, structured output, bounded graph, tool permissions, checkpoints, budgets, provider fallback, approval gates, cloud and local providers, controlled tools, grounded findings, deterministic authorization, untrusted content, monitoring UI, failure testing, equipment incident workflow).

## Criteria

| ID | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| GMG-1 | Builds, strict typecheck and lint pass | PASS | `docs/test-reports/2026-11-19T06-21-04-verify.md` (`pnpm verify`, every step PASS) |
| GMG-2 | Unit, integration and property tests pass | PASS | `2026-11-19-ghostmind-tests.txt`: 4 files, 33 tests; properties: grounding 1000, parsing 1000, data blocks 1000, permissions 300, budgets 60 |
| GMG-3 | Kernel `agent` role enforced | PASS | `2026-11-19-kernel-tests-agent-role.txt` (42/42, includes `agent-role.test.ts`) |
| GMG-4 | Tested failure modes: provider failures, hallucinated references, malformed output, unauthorized actions, prompt injection, budget exhaustion, interrupted execution | PASS | `failures.test.ts` (18 tests) |
| GMG-5 | Equipment incident investigation and recovery-plan workflow end to end in the browser | PASS on run 3 | `2026-11-19-ghostmind-e2e.txt`. Run 1 failed on a real defect (`interrupt()` in browsers, fixed by C-49); run 2 failed on a test selector |
| GMG-6 | Other local-first journeys unaffected | PASS | `2026-11-19-local-first-e2e.txt` (10/10) |
| GMG-7 | Dependency and secret scans | PASS with findings | `2026-11-19-ghostmind-security-scans.txt`: licenses MIT/Apache-2.0; 1 pre-existing moderate advisory (minimatch in lint tooling, not from LangGraph); gitleaks clean (package, web, e2e, history) |
| GMG-8 | Threat model and limitations updated | PASS | `docs/security/threat-model.md` §4.9 (GM-TM-1..10), `docs/architecture/12-limitations.md` §7 (L-GM-1..10), design review C-44..C-49 |

## Unresolved (explicit)

- **No real model was run.** Every model in every test is a scripted test double; there is no quality, accuracy or latency claim for any LLM (L-GM-2, `docs/blockers.md`).
- OpenAI-compatible and Anthropic adapters are tested only against fakes. Browser CORS toward cloud APIs is not verified.
- No evaluation set (GM-12), no MCP server (GM-13), no Comms agent, no Node host (GM-20).
- `langsmith` env-var egress on Node hosts is documented, not guarded (L-GM-6).
- API keys in the browser host live in localStorage (L-GM-7).
- The injection test is one scenario plus a property test, not a corpus (GM-11 partial).
- Concurrent execution of the same approved proposal on two devices before sync is not tested (GM-TM-9).
- 2026-11-18 TwinForge perf JSON and two screenshots were overwritten by the 2026-11-19 re-run (fixed names in the specs, now dated); the originals are lost.
