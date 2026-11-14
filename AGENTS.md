# AGENTS.md — GhostRelay Engineering Instructions

GhostRelay is a local-first distributed operational intelligence platform ("Autonomous Resilience OS") built for Kiroween 2026, **Frankenstein** category. It lets organizations operate, collaborate, automate, investigate and recover during internet outages, cloud failures and infrastructure disruptions.

These instructions apply to every human and AI agent working in this repository. Detailed context lives in `.kiro/steering/`. If this file and a steering file disagree, this file wins; fix the steering file.

## Mission and modules

| Module | Responsibility |
| --- | --- |
| Ghost Kernel | Distributed local-first runtime |
| RelayNet | Transport-independent synchronization |
| GhostMind | Multi-agent intelligence |
| TwinForge | Interactive digital twins |
| FlowEngine | Visual autonomous workflows |
| TrustVault | Cryptographic trust and evidence |
| TimeMachine | Historical replay and simulation |
| Blackout Labs | Controlled resilience and chaos testing |
| Command Center | Operational monitoring |
| Knowledge Hub | Organizational RAG |
| FieldOps | Everyday field operations |
| Edge Runtime | Local computing and inference |
| Ghost SDK | Extensibility |

## Mandatory engineering rules

1. **Ambition is not limited by the dev machine.** Recommend extra compute (GPU, more RAM, multi-node test rigs, cloud CI) when justified, and record the recommendation in `docs/blockers.md`.
2. **No superficial work.** No prototypes, static dashboards, AI wrappers or disconnected features.
3. **Real functionality.** Persistent data, validated APIs, integrated workflows.
4. **Use established libraries** for cryptography and distributed consensus/CRDTs. Never hand-roll them.
5. **Use official CLI scaffolding** (`create-*`, `cargo new`, `npm create`, `uv init`, etc.) for new packages.
6. **Strict typing, modular architecture, SOLID, explicit domain boundaries.** No cross-module imports except through published interfaces.
7. **Use Kiro natively:** specs, steering, hooks, custom agents, MCP, powers.
8. **Specs per major feature:** `.kiro/specs/<feature>/{requirements,design,tasks}.md`.
9. **Maintain** ADRs (`docs/adr/`), API docs (`docs/api/`), test reports (`docs/test-reports/`), development evidence (`docs/evidence/`).
10. **Test at every level:** unit, integration, end-to-end, property-based, performance, security.
11. **Never fabricate** implementation results, test results or performance metrics. Only report output you actually produced; store raw output under `docs/test-reports/`.
12. **Secrets:** never expose, commit or log them. Never disable security controls.
13. **Label capability status** honestly: `REAL`, `SIMULATED`, `EXPERIMENTAL`, `UNIMPLEMENTED`. Keep `docs/capability-matrix.md` current. Simulated telemetry must be labeled in code, API responses and UI.
14. **Human approval gate** for consequential AI-generated actions (anything that mutates production state, sends data off-node, deletes data, changes trust/keys/permissions, or triggers workflows with side effects). Approvals are recorded in the TrustVault audit log.
15. **No silent scope reduction.** Document blockers in `docs/blockers.md` with a technically sound alternative.
16. **Working code at every phase boundary.** Main branch builds and tests pass, or the failure is documented.
17. **Inspect before modifying.** Read existing code and docs before changing them.
18. **Phase gating.** Do not start the next major phase until the current phase's acceptance criteria are verified, or unresolved failures are explicitly documented in `docs/phase-gates/`.

## Version and API validation

Before pinning any dependency, framework, protocol or config format, check the **current official documentation** (and the package registry for latest stable versions). Record the version, source URL and date in the relevant ADR. Do not rely on memory for versions or APIs.

## Hackathon compliance (Kiroween 2026, Frankenstein)

Source: https://kiroween.devpost.com/ (verified 2026-11-14). Re-check the Rules tab before submission.

- Project must be new, built between **Oct 30 and Dec 4, 2026**. Deadline: **Dec 4, 2026, 2:00 PM PT**.
- Public **GitHub** repo with an OSI-approved `LICENSE` detectable by GitHub (currently MIT).
- `.kiro/` must be at the repo root and committed. **Never add `.kiro/` or its subfolders to `.gitignore`.**
- Repo must contain all source, assets and run instructions.
- Demo video under 3 minutes, public on YouTube, showing the project on its target device. No copyrighted music or third-party trademarks.
- Submission write-up on Kiro usage: specs, steering, hooks, custom agents, MCP, powers, property-based testing.
- Keep `docs/evidence/kiro-usage.md` updated as work happens so the write-up uses real evidence.

## Where things are

| Need | Location |
| --- | --- |
| Architecture and invariants | `docs/architecture/` (start with `README.md`), summary in `.kiro/steering/architecture.md` |
| Decisions | `docs/adr/` |
| Correctness properties (P-*) | `docs/architecture/13-correctness-properties.md` |
| Known design contradictions and spikes | `docs/architecture/14-design-review.md` |
| Threat model and security tests (ST-*) | `docs/security/threat-model.md` |
| API contracts and event catalog | `docs/api/` |
| Feature specs (requirements, design, tasks) | `.kiro/specs/<feature>/` (15 specs) |
| Phases, gates, dependencies | `docs/roadmap.md`, `docs/phase-gates/` |
| System acceptance criteria | `docs/acceptance-criteria.md` |
| Validated versions | `.kiro/steering/tech.md` |
| Capability status | `docs/capability-matrix.md` |
| Dev setup, Compose profiles, commands | `docs/development/setup.md` |
| What is verified and what is not | `docs/development/verification-report.md`, `docs/test-reports/` |
| Custom agents and hooks | `.kiro/agents/`, `.kiro/hooks/` |

Before reporting work as done, run `pnpm verify` (add `-- --infra` when infrastructure is involved) and cite the generated report.

Phase 0 (design) is complete with one documented partial (Mermaid syntax unverified, closed by task F-12). Phase 1 infrastructure foundation is in place (ADR 0019). Local infrastructure verification is blocked by dev-machine resources (`docs/blockers.md`).

## Workflow

1. Read `.kiro/steering/*` and relevant specs.
2. Write or update the spec (requirements → design → tasks) and get approval.
3. Implement task by task. Commit small, with conventional commit messages.
4. Run tests. Save real output to `docs/test-reports/`.
5. Update capability matrix, ADRs and evidence.
6. Pass the phase gate before moving on.

## Definition of done

A change is done when: it builds; strict type checks pass; tests at the relevant levels pass (with real output saved); security implications are reviewed; docs and the capability matrix are updated; no secrets are present; and any consequential AI action is behind an approval gate.
