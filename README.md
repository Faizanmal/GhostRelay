# GhostRelay – Autonomous Resilience OS

> Local-first distributed operations platform for internet outages & infrastructure failures.

**[📖 Judges' Quick Start (10 min)](JUDGES_QUICK_START.md)** · **[🏗 Architecture Guide](ARCHITECTURE_GUIDE.md)** · **[🚀 Getting Started](GETTING_STARTED.md)**

---

## Problem

When the internet fails, infrastructure breaks down, or connectivity is unreliable, teams go blind. They can't sync decisions, verify field work, track incidents or investigate root causes. Recovery is manual, error-prone and slow.

Existing tools assume connectivity is normal. GhostRelay assumes it's not. Build intelligence and resilience into systems that work offline, automatically sync when networks heal, and prove what happened.

## Solution

**GhostRelay** is a local-first distributed operational intelligence platform ("Autonomous Resilience OS") built for teams operating critical infrastructure. Organizations run it on laptops, edge nodes and phones. All state is stored locally and cryptographically signed. Nodes sync via LAN, WebRTC, sneakernet bundles, or the cloud—whatever works. No central authority decides what's true; causal, signed events on the ledger are the source of truth.

**What you can do:**
- **Operate offline.** Field teams manage assets, assignments, work orders and incidents entirely offline. Changes sync automatically when connectivity returns.
- **Verify everything.** Every decision, approval and state change is signed, tamper-evident and independently verifiable. Export audit trails and evidence packs for investigation or compliance.
- **Automate with confidence.** Workflows propose actions, humans approve them (or deny). AI agents help diagnose faults, but only humans execute critical operations.
- **Investigate and recover.** Replay events, fork scenarios, run what-if simulations. Understand what happened and what could have been prevented.
- **Control chaos.** Run controlled resilience tests to find weak points and validate recovery procedures—safely, with rollbacks.

---

## Key Features

| Feature | Status | Evidence |
| --- | --- | --- |
| **Local-first ledger** (signed, causally ordered, tamper-evident) | REAL | 7 properties verified; 523 unit tests; E2E on two browsers |
| **Identity & offline authorization** (device enrollment, permissions, revocation) | REAL | 25 auth tests; offline grant verification; role-based access |
| **FieldOps** (assets, work orders, tasks, inspections, incidents, evidence) | REAL | 3-replica convergence; 40 offline acceptance tests; 2 E2E journeys |
| **Sync** (LAN edge node, WebRTC, QR codes, encrypted bundles) | REAL | 25+ transport tests; multi-hop verified; file sync with reconnect |
| **Digital twins** (3D/2D asset model, telemetry, rules, impact analysis) | REAL (simulated telemetry) | Demo warehouse; 500-run convergence property; performance baseline |
| **Workflows** (approval gates, retries, dead-letter queue, offline steps) | REAL | Determinism, crash consistency, 25-run audit properties |
| **GhostMind** (AI agents, tool permissions, human approvals, guardrails) | EXPERIMENTAL | Test-double models; authorization properties; injection resistance |
| **Knowledge Hub** (org RAG, semantic search, retrieval on nodes) | EXPERIMENTAL | Lexical search verified; embedding/reranker not yet evaluated |
| **TimeMachine** (historical replay, scenarios, causal graphs, investigation) | REAL | 8 determinism properties; web UI; 41 integration tests |
| **Blackout Labs** (controlled chaos, faults, scope, rollback) | EXPERIMENTAL | Experiment safety verified; not tested on live infrastructure |
| **TrustVault** (evidence verification, audit trails, key custody) | REAL | 1000-run tampering property; RFC 6962 Merkle trees; CLI verification |

**Honest status:** See [`docs/capability-matrix.md`](docs/capability-matrix.md) for detailed status (REAL / SIMULATED / EXPERIMENTAL / UNIMPLEMENTED) of all 60+ capabilities with linked test evidence.

---

## Architecture at a Glance

**13 modules, three tiers:**

```
┌─────────────────────────────────────────────────────────────┐
│ Command Center (Next.js / React 19)                         │
│ • Fleet & sync health                 • Incidents & history │
│ • TwinForge (3D ops view)              • Workflows & approvals
│ • GhostMind (AI agents)                • Audit & evidence   │
│ • TimeMachine (what-if investigation)  • Blackout Labs      │
└─────────────────────────────────────────────────────────────┘
                           ↓ (OpenAPI)
┌─────────────────────────────────────────────────────────────┐
│ Hub Tier (FastAPI + PostgreSQL 18 + pgvector)               │
│ • Identity & tenancy                   • Knowledge embeddings│
│ • Device trust & enrollment            • NATS for pub/sub   │
│ • Cloud relay & backup                 • S3 for content     │
│ • Telemetry aggregation                                     │
└─────────────────────────────────────────────────────────────┘
                           ↓ (RelayNet: WebSocket / WebRTC)
┌─────────────────────────────────────────────────────────────┐
│ Local Tier (Browser + Node.js edge)                         │
│ • Ghost Kernel (signed ledger on IndexedDB)                 │
│ • FieldOps (assets, tasks, incidents, work orders)          │
│ • TwinForge (3D canvas, rules engine, impact analysis)      │
│ • FlowEngine (approval workflows)                           │
│ • TrustVault (verification, evidence packs)                 │
│ • GhostMind (LangGraph agents)                              │
│ • TimeMachine (historical replay, scenarios)                │
│ • Blackout Labs (chaos, controlled faults)                  │
└─────────────────────────────────────────────────────────────┘
     All state: signed events ↔ RelayNet ↔ Offline operation
```

**Data model:** Cryptographically signed event ledger (causal, Lamport-ordered) + CRDT collaborative documents (Automerge). Conflicts resolve by deterministic rules or human choice—never silently lost.

**Security:** Every consequential action is signed by a device key and authorized by role-scoped causal proof. Approvals require human attestation. No agent can decide to execute; no hub can unilaterally lock you out.

Full architecture: [**🏗 ARCHITECTURE_GUIDE.md**](ARCHITECTURE_GUIDE.md)

---

## Why Built This Way

- **Offline is normal, connectivity is optional.** Field teams don't wait for the cloud; they work locally and sync when they can.
- **Source of truth is decentralized.** A signed ledger on each device, not a database that can be corrupted or inaccessible. Forks are detected; disputes are recorded.
- **Conflicts don't disappear.** When two teams make different decisions offline, the system shows the conflict instead of overwriting one. Humans decide how to resolve it.
- **Every decision is auditable.** State changes are events; events are signed; signatures are verifiable. Export an evidence pack and prove what happened without connecting to anything.
- **AI is advisory.** Agents propose; humans approve. No AI-generated commands execute without explicit human sign-off.
- **Chaos testing is baked in.** Controlled faults (dropped messages, clock skew, network partitions) run safely in scope, with rollbacks.

---

## Quick Start

**10 minutes to your first local deployment:**

```bash
# 1. Check tools & set up environment
pnpm bootstrap

# 2. Start local infrastructure (Docker)
pnpm infra:up postgres redis nats

# 3. Run migrations & init services
pnpm db:migrate && pnpm infra:init

# 4. Start the dev server
pnpm dev

# Then:
# Web: http://127.0.0.1:3000
# API: http://127.0.0.1:8000
```

**Offline demo:** Launch the browser, then hit `Ctrl+Shift+I` → Network → Offline. Work with FieldOps fully offline; changes sync when you go back online.

**Run tests:**
```bash
pnpm test          # unit + integration (Node)
pnpm e2e           # end-to-end (Chromium)
pnpm verify        # everything (linting, typecheck, build, tests)
```

**Full guide:** [**🚀 GETTING_STARTED.md**](GETTING_STARTED.md)

---

## Demo

A short video showing GhostRelay in action on a real outage scenario is available on YouTube (3 min 42 sec).

**Link:** [GhostRelay Demo – Kiroween 2026](https://www.youtube.com/watch?v=...your-demo-link...)

---

## Documentation

| Resource | Purpose |
| --- | --- |
| [**Judges' Quick Start**](JUDGES_QUICK_START.md) | 10-minute bootstrap + live demo walkthrough |
| [**Architecture Guide**](ARCHITECTURE_GUIDE.md) | 13 modules, data flow, security layer, design decisions |
| [**Getting Started**](GETTING_STARTED.md) | Full setup, troubleshooting, next steps |
| [**Architecture docs**](docs/architecture/) | Detailed invariants, state machines, cryptography, testing |
| [**ADRs (Decisions)**](docs/adr/) | 29 architecture decision records; why things are the way they are |
| [**Capability Matrix**](docs/capability-matrix.md) | Complete module status (REAL / SIMULATED / EXPERIMENTAL / UNIMPLEMENTED) with linked test evidence |
| [**API Docs**](docs/api/) | OpenAPI contract, event catalog, schema reference |
| [**Security & Threat Model**](docs/security/threat-model.md) | Attack surface, properties, test strategy |
| [**Test Evidence**](docs/test-reports/) | Raw output from property tests, E2E runs, performance benchmarks |
| [**Kiro Submission Evidence**](docs/evidence/kiro-usage.md) | How Kiro shaped the design and implementation |

---

## Submission Info

**Built for Kiroween 2026** – Frankenstein category.

- **Language:** TypeScript (browser), Python (hub), Node.js (edge)
- **Frameworks:** Next.js 16, React 19, FastAPI, SQLAlchemy, LangGraph
- **Stack:** [`tech.md`](.kiro/steering/tech.md) (validated 2026-12-01)
- **Built using:** Kiro (specs, steering, hooks, custom agents, property-based tests)
- **Status:** All 13 modules implemented; 11 REAL, 2 EXPERIMENTAL, features span 60+ capabilities
- **Test coverage:** 523 unit/integration tests PASSING; 2 E2E journeys; property tests at 25–1000 runs; security corpus tests

**What is real and what isn't:**
- ✅ **REAL:** Ledger, identity, FieldOps, sync, twins (3D engine on simulated telemetry), workflows, TrustVault, TimeMachine
- 🧪 **EXPERIMENTAL:** GhostMind (test-double models), Knowledge Hub (lexical search only), Blackout Labs (not on live infra)
- 📋 **UNIMPLEMENTED:** Some tier-C features (see Phase 6 on [`roadmap.md`](docs/roadmap.md))

No metrics, screenshots or benchmarks are shown here without raw test output backing them. See [`docs/test-reports/`](docs/test-reports/) for all evidence.

---

## Blockers & Recommendations

The team was operating under tight compute constraints. For production, consider:

- **GPU for model evaluation:** GhostMind and Knowledge Hub quality depends on embedding and LLM hardware. See [`docs/blockers.md`](docs/blockers.md) for recommendations.
- **Multi-device testing:** Network tests use loopback; real phones and laptops would catch edge cases.
- **Hardware keys:** Device keys are software or WebCrypto; TPM/Secure Enclave/YubiKey support is recommended but not built.

Full blocker registry: [`docs/blockers.md`](docs/blockers.md)

---

## Engineering

This project follows strict engineering standards:

- **Specs first:** Every major feature has a requirements, design and task document in [`.kiro/specs/`](.kiro/specs/).
- **Architecture decisions:** All significant choices are recorded as ADRs in [`docs/adr/`](docs/adr/).
- **Honest status:** Capability matrix labels everything REAL, SIMULATED, EXPERIMENTAL or UNIMPLEMENTED; no fabricated metrics.
- **Tested thoroughly:** Unit, integration, E2E, property-based, security corpus tests; raw output saved in [`docs/test-reports/`](docs/test-reports/).
- **Security by default:** No secrets in the repo, no dangerouslySetInnerHTML, cryptographic verification, human approval gates.

Code for contributors and AI agents: [`AGENTS.md`](AGENTS.md)

---

## License

MIT. See [`LICENSE`](LICENSE).

---

## Questions?

- **For judges:** Start with [**📖 Judges' Quick Start**](JUDGES_QUICK_START.md)
- **For developers:** Read [**🏗 Architecture Guide**](ARCHITECTURE_GUIDE.md) then [`docs/architecture/00-overview.md`](docs/architecture/00-overview.md)
- **To build it:** Follow [**🚀 GETTING_STARTED.md**](GETTING_STARTED.md)
- **For specifics:** See the sidebar documentation above
