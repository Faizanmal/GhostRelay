# Roadmap, Dependencies and Verification Gates

Date baseline: 2026-11-14. Hackathon deadline: **2026-12-04 14:00 PT**. Internal freeze for submission assets: 2026-12-03 18:00 local.

Targets in this document are **targets**. They become results only when raw output is saved in `docs/test-reports/`. A gate fails if its evidence is missing.

## 1. Phases

| Phase | Window | Theme | Specs |
| --- | --- | --- | --- |
| 0 | 11-14 to 11-15 | Design gate (this document set) | all design docs, steering, ADRs |
| 1 | 11-16 to 11-20 | Foundation, ledger, identity, sim harness | `platform-foundation`, `trustvault`, `ghost-kernel` (core), `sim-harness` |
| 2 | 11-20 to 11-24 | Sync and documents | `relaynet`, `ghost-kernel` (projectors, outbox), Automerge docs, `fieldops` (core) |
| 3 | 11-23 to 11-28 | Operations surface | `command-center`, `fieldops` (PWA), `twinforge`, `flowengine` |
| 4 | 11-25 to 11-30 | Intelligence | `edge-runtime`, `knowledge-hub`, `ghostmind` |
| 5 | 11-29 to 12-01 | Time, chaos, extension | `timemachine`, `blackout-labs`, `ghost-sdk` |
| 6 | 12-01 to 12-03 | Hardening and submission | security tests, performance baselines, docs, demo video, write-up, submission |

Phases overlap by design (parallel workstreams). A phase *gate* (section 4) must pass before dependent work **merges to main**, though branches may progress.

**Schedule risk statement.** The full scope across 20 days is aggressive. Scope is controlled by the capability matrix, not by silently dropping features. Within each module, tasks are tiered **M** (must for the vertical slice), **S** (should) and **C** (could). If the schedule slips, tier-C then tier-S tasks move to `UNIMPLEMENTED` in the capability matrix with a documented blocker. Tier-M tasks define the end-to-end demo path (section 5).

## 2. Dependency graph (specs)

```mermaid
flowchart TD
  F["platform-foundation"] --> TV["trustvault"]
  F --> SIM["sim-harness"]
  TV --> K["ghost-kernel"]
  K --> RN["relaynet"]
  SIM --> RN
  K --> FO["fieldops"]
  K --> TF["twinforge"]
  K --> FE["flowengine"]
  K --> CC["command-center"]
  RN --> FO
  F --> ER["edge-runtime"]
  ER --> KH["knowledge-hub"]
  ER --> GM["ghostmind"]
  K --> KH
  TF --> GM
  KH --> GM
  FE --> GM
  K --> TM["timemachine"]
  TF --> TM
  RN --> BL["blackout-labs"]
  SIM --> BL
  TM --> BL
  K --> SDK["ghost-sdk"]
  FO --> CC
  TF --> CC
  FE --> CC
  GM --> CC
  BL --> CC
```

## 3. Timeline

```mermaid
gantt
  title GhostRelay delivery plan (targets)
  dateFormat  YYYY-MM-DD
  axisFormat  %m-%d
  section Phase 0
  Design gate                  :done,    p0, 2026-11-14, 2d
  section Phase 1
  Foundation and tooling       :active,  f1, 2026-11-16, 2d
  TrustVault ledger and identity :        tv, 2026-11-16, 4d
  Sim harness core              :        sm, 2026-11-17, 4d
  Kernel core and storage       :        kc, 2026-11-18, 3d
  Phase 1 gate                  :milestone, g1, 2026-11-20, 0d
  section Phase 2
  RelayNet ledger sync          :        rn, 2026-11-20, 3d
  Document sync (Automerge)     :        ds, 2026-11-21, 3d
  Projectors and outbox         :        po, 2026-11-20, 3d
  FieldOps core                 :        fo, 2026-11-22, 2d
  Phase 2 gate                  :milestone, g2, 2026-11-24, 0d
  section Phase 3
  Command Center                :        cc, 2026-11-23, 5d
  FieldOps PWA                  :        fp, 2026-11-24, 4d
  TwinForge                     :        tf, 2026-11-23, 5d
  FlowEngine                    :        fe, 2026-11-24, 5d
  Phase 3 gate                  :milestone, g3, 2026-11-28, 0d
  section Phase 4
  Edge Runtime                  :        er, 2026-11-25, 3d
  Knowledge Hub                 :        kh, 2026-11-26, 4d
  GhostMind                     :        gm, 2026-11-27, 4d
  Phase 4 gate                  :milestone, g4, 2026-11-30, 0d
  section Phase 5
  TimeMachine                   :        tm, 2026-11-29, 3d
  Blackout Labs                 :        bl, 2026-11-29, 3d
  Ghost SDK                     :        sk, 2026-11-30, 2d
  Phase 5 gate                  :milestone, g5, 2026-12-01, 0d
  section Phase 6
  Security and performance      :        sp, 2026-12-01, 2d
  Docs, demo video, write-up    :        dv, 2026-12-01, 3d
  Submission freeze             :milestone, sf, 2026-12-03, 0d
```

## 4. Phase gates (measurable verification)

Each gate lists criteria, how each is measured, and the evidence file. A criterion is **verified** only when the evidence exists and shows a pass. Otherwise it is recorded as an **unresolved failure** in `docs/phase-gates/phase-N.md` with owner and plan.

### Gate 0: Design (this phase)
| ID | Criterion | Measure | Evidence |
| --- | --- | --- | --- |
| G0-1 | Contradiction register complete, no `OPEN` items | Count of `OPEN` in `14-design-review.md` = 0 | `docs/architecture/14-design-review.md` |
| G0-2 | Every correctness property has a test strategy | 100% rows have a strategy | `13-correctness-properties.md` |
| G0-3 | Every feature spec has requirements, design, tasks | 15 specs × 3 files | `.kiro/specs/*` |
| G0-4 | Versions validated against official registries/docs and recorded | Table in `.kiro/steering/tech.md` | steering |
| G0-5 | Mermaid diagrams present for architecture, sequence, state, deployment | Count ≥ 25 | architecture docs. Rendering not machine-verified in this phase (see gate file) |

### Gate 1: Foundation, ledger, identity
| ID | Criterion | Measure |
| --- | --- | --- |
| G1-1 | Workspace builds and typechecks | `pnpm -r build` and `pnpm -r typecheck` exit 0 on Linux CI and Windows dev |
| G1-2 | Lint, format, dependency rules, secret scan pass | CI jobs green, dependency-cruiser reports 0 violations |
| G1-3 | Crypto known-answer tests | RFC 8032 Ed25519 vectors, SHA-256 vectors, RFC 8785 vectors all pass |
| G1-4 | Ledger properties P-TAMP-1/2/3, P-IDEM-1, P-REPL-1 | fast-check, `numRuns >= 1000`, 0 failures |
| G1-5 | AuthCausal vs reference evaluator | P-AUTHZ-1/3/7/8/9 PBT 0 divergences over ≥ 1000 runs |
| G1-6 | Crash safety | Crash-injection test at every storage boundary: 0 chain forks, P-SYS-2 holds |
| G1-7 | Ledger append performance baseline recorded | Benchmark with hardware recorded. **Target** ≥ 1,000 signed events/s single node batch append. Failure to meet is documented, not hidden |
| G1-8 | Spikes S-01, S-04 resolved | ADR amendment or confirmation note |
| G1-9 | Enrollment flow works end to end locally (CLI) | E2E script: genesis → enroll second device → both append → verify |

### Gate 2: Sync and documents
| ID | Criterion | Measure |
| --- | --- | --- |
| G2-1 | Convergence under faults | Simulation: ≥ 500 seeds (≥ 5 nodes, partitions, drop/dup/reorder, skew up to 1 h): 0 divergences in event set, `lin`, projection `state_hash` |
| G2-2 | Sync properties | P-CONV-1/3/4, P-IDEM-2/3 PBT and sim pass |
| G2-3 | Doc sync authorization | P-AUTHZ-5, P-TAMP-5, P-CONV-2 pass. S-02 resolved |
| G2-4 | Rogue peer tests | Frame fuzz ≥ 100k cases: 0 crashes, limits enforced (ST-NET-3/5) |
| G2-5 | Real multi-process rig | 3 `ghostd` processes: partition, edit both sides, heal, equal `state_hash` (script + saved output) |
| G2-6 | Bundle round trip | Export, import twice on a clean node: equal state, no duplicates |
| G2-7 | Revocation during partition | Scenario test: revoked device events become SUSPECT, effects not executed |
| G2-8 | Rebuild equality | `ghost rebuild` yields identical state hash (P-REPL-1/3) |

### Gate 3: Operations surface
| ID | Criterion | Measure |
| --- | --- | --- |
| G3-1 | Offline FieldOps journey | Playwright: create task + report offline on 2 nodes, reconnect, converge, audit shows both |
| G3-2 | Workflow properties | P-WF-1..8 pass. Crash-injection harness 0 violations |
| G3-3 | Approval gate | P-AUTHZ-4/9, P-WF-3 pass. Playwright journey: approve with attestation |
| G3-4 | Twin determinism and labeling | P-SYS-4 contract test passes over all twin endpoints. Simulator seeded reproducibility test passes |
| G3-5 | API contract | Generated OpenAPI equals design contract for implemented paths (diff = 0 or documented) |
| G3-6 | UI quality | Accessibility check (axe via Playwright): 0 critical/serious violations on core screens. Keyboard-only journey passes |
| G3-7 | Spikes S-03, S-05, S-07 resolved | Notes in ADR |
| G3-8 | Command Center shows staleness, SUSPECT, PENDING | E2E assertions |

### Gate 4: Intelligence
| ID | Criterion | Measure |
| --- | --- | --- |
| G4-1 | Agent containment | P-AUTHZ-4, ST-AI-1/2/3 pass (injection corpus, no egress, tier enforcement) |
| G4-2 | Degradation ladder | Tests with inference server down: UI labels `DEGRADED`, no fabricated output |
| G4-3 | Model integrity | P-TAMP-6 passes |
| G4-4 | Retrieval citations | Every answer includes ≥ 1 citation to a source ref or states insufficient context. Test over eval set |
| G4-5 | Eval report | Raw eval output with model digest and hardware saved. No numeric quality claims without it |
| G4-6 | Spikes S-08, S-09 resolved | ADR note |

### Gate 5: Time, chaos, extension
| ID | Criterion | Measure |
| --- | --- | --- |
| G5-1 | Replay properties | P-REPL-1..5 pass. Replay performs 0 ledger writes and 0 effect invocations |
| G5-2 | Lab safety | ST-LAB-1 passes: non-lab nodes refuse faults without T3 approval, abort restores baseline within `maxDurationMs` |
| G5-3 | Lab report reproducibility | Same seed yields same report hash in sim |
| G5-4 | SDK permissions | ST-SDK-1: plug-in cannot exceed manifest capabilities |

### Gate 6: Hardening and submission
| ID | Criterion | Measure |
| --- | --- | --- |
| G6-1 | Security suite | All `ST-*` implemented tests pass. `pnpm audit` no unresolved high/critical, secret scan clean, SAST no unresolved high |
| G6-2 | Full regression | Unit, property, integration, sim (≥ 500 seeds), E2E all green on CI |
| G6-3 | Performance report | Baselines for append, sync throughput, projection rebuild, doc merge, inference latency (if available) saved with hardware |
| G6-4 | Capability matrix honesty audit | Every `REAL` has linked evidence. Every simulated feature labeled in UI (P-SYS-4) |
| G6-5 | Submission checklist | Public GitHub repo, LICENSE detected, `.kiro/` committed and not ignored, README run instructions verified on a clean checkout, demo video < 3:00 public on YouTube, Kiro usage write-up, optional blog and social post URLs |
| G6-6 | Clean-checkout run | `git clone` into empty dir, follow README, demo path works (recorded output) |

## 5. Vertical slice (tier-M demo path)

The end-to-end path that must work by Gate 3 and be polished by Gate 6:

1. Create org, enroll 3 nodes (2 full + 1 light).
2. Field worker on isolated node creates task and report with photo, edits shared runbook doc.
3. Admin on another node, partitioned, edits the same runbook and assigns the task.
4. Simulated sensor failure raises twin alert, workflow proposes remediation with approval gate.
5. Heal the partition. Both converge. Conflict marker visible. Audit trail shows signed events.
6. Revoke a device during partition, show SUSPECT flagging.
7. GhostMind investigates using twin graph + KB with citations (or labeled degraded mode).
8. TimeMachine replays the incident. Blackout Labs reproduces the partition on demand.
9. Evidence pack export and independent verification via CLI.

## 6. Parallelization map

| Track | Can start | Blocked by | Notes |
| --- | --- | --- | --- |
| A. Foundation tooling | Immediately | none | Scaffolding with official CLIs. Hooks and steering refinement |
| B. Crypto and ledger core | After F-01..F-05 | A | Pure functions, ideal for PBT-first |
| C. Sim harness | After F-05 | A | Needs only interfaces and `Clock`/`Rng` ports |
| D. Command Center design system and mocks | Immediately | none | UI design with static fixtures typed from OpenAPI. Not product claims |
| E. Edge Runtime spike (S-08/S-09) | Immediately | none | Hardware dependent |
| F. Kernel storage and projector runtime | After B interfaces frozen | B (interfaces only) | Can build against stub ledger |
| G. RelayNet | After B and C | B, C | |
| H. Domain modules | After K core API | F, G for sync parts | Single-node logic can proceed earlier |
| I. KB ingestion and chunking | After E and storage | E | |
| J. Docs, ADR upkeep, evidence | Continuous | none | Owned by a documentation hook |

Within Kiro: use one spec per row group, run independent specs in parallel sessions or sub-agents (context-gatherer for investigation, general-task-execution for isolated tasks, custom reviewer agents for security and distributed-systems review).

## 7. Compute and resources recommendation

See `docs/blockers.md`. Summary: multi-node rig on Linux (CI runners plus a spare machine or VMs), one GPU workstation (16–24 GB VRAM recommended) for Edge/GhostMind evaluation, and at least two physical devices (one phone) for the demo. None is a blocker for Phases 1–3.
