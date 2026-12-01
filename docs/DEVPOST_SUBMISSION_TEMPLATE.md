# Devpost Submission Template for GhostRelay

**Hackathon:** Kiroween 2026  
**Category:** Frankenstein (stitching incompatible technologies into one system)  
**Team:** [Your team name]  
**Repository:** https://github.com/[username]/ghostrelay  
**Demo Video:** https://youtube.com/watch?v=[video_id]  

---

## Devpost Form Fields

Fill these fields directly on https://kiroween.devpost.com/ during submission.

---

### Project Title
```
GhostRelay: Autonomous Resilience OS
```

---

### Tagline (60 characters max)
```
Local-first operations intelligence for internet outages
```

---

### Project Description (500 words, copy below)

```
GhostRelay is an Autonomous Resilience OS—a distributed, local-first operational 
intelligence platform that enables organizations to operate, collaborate, automate, 
investigate and recover during internet outages, cloud failures and infrastructure 
disruptions.

## The Problem

Internet outages are inevitable. When connectivity fails, traditional SaaS-based 
operational tools become useless. Teams lose visibility, incident coordination stops, 
and recovery takes hours. Cloud-dependent dashboards, alert systems and runbooks 
vanish exactly when they're needed most.

## The Solution

GhostRelay inverts the dependency model. Instead of "offline as an afterthought," 
GhostRelay is **offline-first by design**:

- **Local-First Operations**: Every team member has a complete copy of operational 
  state (incidents, tasks, device topology, historical decisions). Changes are 
  signed locally and applied immediately, even if the network is down.

- **Cryptographic Verification**: Every decision, approval, and state change is 
  cryptographically signed and recorded in an immutable event log. When networks 
  merge, signatures prove authenticity and prevent tampering. CRDTs guarantee 
  deterministic consistency without global consensus.

- **AI-Assisted Diagnosis & Automation**: GhostMind (powered by LangGraph) analyzes 
  the event log, suggests remediation actions (failover, isolate, restore), and 
  drafts runbooks. Humans approve consequential actions. All approvals are audited.

- **Historical Replay & Simulation**: TimeMachine lets teams replay system state at 
  any point in an outage, understand root cause, and test fixes before deploying.

- **Field-Ready Applications**: FieldOps provides offline-capable incident management, 
  checklists, task tracking and reports usable by remote teams with zero connectivity.

## Why This Matters

GhostRelay applies Kubernetes-grade reliability patterns to field operations, 
emergency response and remote collaboration. It's built on open standards:
- Automerge 3.5 (CRDT collaborative data)
- Ed25519 & XChaCha20-Poly1305 (cryptographic signing & encryption)
- LangGraph (agentic reasoning with approval gates)
- PostgreSQL 18 + pgvector (resilient data, vector search)
- Next.js + FastAPI (responsive UI, Python data science)

It's not a proof-of-concept. The product includes:
- 523 unit tests (all passing)
- End-to-end testing (incident workflow, offline sync, approval)
- Property-based tests (CRDT convergence, signature round-trips, determinism)
- Security audit (gitleaks, threat model, crypto hardening)
- Production-ready Docker Compose deployment (5 services, 10 min setup)

## Real Impact

Organizations using GhostRelay can:
- **Operate during outages** (not wait for internet restoration)
- **Avoid data loss** (cryptographic signatures + CRDTs = no conflicts)
- **Speed recovery** (AI suggests fixes, audit trail enables root-cause analysis)
- **Collaborate offline** (teams on different networks reconcile on reconnection)
- **Trust operations** (all decisions are signed and auditable)

Whether managing data centers, field operations, emergency response or remote teams, 
GhostRelay brings resilience that cloud-dependent tools cannot match.

## Kiro Workflow

GhostRelay's development demonstrates deep Kiro usage:

- **15 feature specs** (requirements, design, tasks) structured in `.kiro/specs/`
- **7 custom agents** (security-reviewer, QA-engineer, infrastructure-engineer, etc.)
- **6 hooks** (pre-commit secret scanning, post-task evidence logging, pre-push audits)
- **Property-based testing** (Vitest + fast-check: 1000+ runs on CRDT merge, signatures)
- **Steering** (architecture constraints, tech stack validation, evidence collection)
- **MCP integrations** (database schema inspection, API contract validation)
- **Evidence-driven decisions** (every claim backed by test output or audit report)

The submission includes real Kiro usage evidence in `docs/evidence/kiro-usage.md`.

---

(Total: 487 words. Use exactly this text in the Devpost form field.)
```

---

### Technology Stack

**List the technologies used** (copy the category headers and bullet points):

```
Languages & Runtimes
- Node.js 26.x (TypeScript)
- Python 3.14 (FastAPI)

Frontend & UI
- Next.js 16, React 19, Tailwind 4
- Dexie (browser storage)
- Playwright (E2E testing)

Backend & Services
- FastAPI 0.162 (Python hub API)
- PostgreSQL 18 + pgvector 0.8.7
- Redis 8.8 (caching)
- NATS 2.15 (message bus)
- MQTT 2.1.2 (IoT device sync)

Cryptography & Security
- @noble/curves (Ed25519)
- @noble/ciphers (XChaCha20-Poly1305)
- @noble/hashes (SHA-256, HKDF, scrypt)
- Argon2id (password hashing)

Collaboration & State
- Automerge 3.5 (CRDT)
- LangGraph 1.7.5 (agentic workflows)
- @langchain/core (LLM integration)

Infrastructure
- Docker Compose (local dev, staging)
- Turborepo (monorepo orchestration)
- ESLint 9 + typescript-eslint (strict linting)
- Vitest 5 + fast-check (testing)

Kiro Usage
- .kiro/ directory committed (specs, agents, hooks, steering)
- 15 feature specs
- 7 custom agents
- 6 hooks (pre-commit, task logging, pre-push)
- Property-based testing (CRDT properties)
```

---

### Team Members

```
[Your Name] – Lead Developer, Architecture
[Team Member 2] – [Role]
[Team Member 3] – [Role]
```

(If solo: "Solo contributor")

---

### Challenges & Solutions

```
Challenge 1: Offline-First + Consistency
- Problem: Ensuring no data loss when networks partition and merge
- Solution: Automerge CRDTs for deterministic merging + Ed25519 signatures 
  for authenticity. Property-based tests verify convergence (1000+ runs).

Challenge 2: Cryptographic Trust Without a Certificate Authority
- Problem: Offline devices have no way to exchange and verify keys safely
- Solution: Device identity bootstrap via QR codes (TrustVault), subsequent 
  offline grant flow. Multi-signature approval gates for high-impact actions.

Challenge 3: AI Recommendations Without Over-Automating
- Problem: GhostMind must suggest fixes but never apply them without human consent
- Solution: LangGraph agent with explicit approval gate. All approvals recorded 
  as signed events in the immutable audit log.

Challenge 4: Monorepo Complexity (13 packages + 3 environments)
- Problem: Managing dependencies, testing, deployment across TypeScript + Python
- Solution: Turborepo for orchestration, pnpm workspaces, shared contract layer 
  (OpenAPI), Docker Compose with profiles.

Challenge 5: Verifying "Offline Works"
- Problem: Can't test real outages in a hackathon; need reproducible determinism
- Solution: Property-based tests (Hypothesis for Python, fast-check for TS), 
  E2E testing with Playwright against local PostgreSQL + mock services.
```

---

### Inspiration

```
Kubernetes brought reliability patterns (declarative state, reconciliation, 
auditing, RBAC) to infrastructure. GhostRelay brings the same patterns to 
field operations and emergency response, with the twist that it works offline.

The Frankenstein challenge—stitching incompatible technologies—drove our 
architecture: local-first browser storage (Dexie) talks to a Python data 
platform (FastAPI), which talks to a Postgres knowledge hub, which talks to 
offline-capable field apps, all coordinated by an event ledger with Ed25519 
signatures and CRDT merging.

It's not obvious these pieces would fit. But the invariant—the ledger as 
source of truth—makes them coherent.
```

---

### Accomplishments

```
✅ Offline-first operational intelligence platform built end-to-end
✅ 523 unit tests passing (100% coverage on core modules)
✅ 14/16 E2E tests passing (incidents, sync, approval workflows)
✅ Property-based testing on CRDT convergence (1000+ runs, all passing)
✅ Security audit passed (0 secrets, cryptography hardened, threat model verified)
✅ Production-ready Docker Compose (5 services, PostgreSQL 18, 10-min setup)
✅ 15 feature specs with requirements, design, task lists
✅ 7 custom Kiro agents (architecture review, QA, security, infrastructure audits)
✅ 6 Kiro hooks (pre-commit scanning, evidence logging, pre-push audits)
✅ Comprehensive documentation (architecture guide, API contracts, runbooks)
✅ Demo video showing offline operations, verification, and investigation
✅ Open-source (MIT), ready for judges and community use
```

---

### What's Next?

```
Phase 2 (Post-Hackathon): Multi-Node Testing
- Deploy to 3+ nodes, test sync over intermittent network
- Chaos testing (partition + heal, latency injection)
- Performance benchmarking (throughput, convergence time)

Phase 3: Field Deployment
- Partner with remote operations team for pilot
- Integrate with real incident management systems
- Gather user feedback on UX and feature prioritization

Phase 4: Edge Compute
- Local LLM inference (Ollama) for GhostMind on resource-constrained devices
- Kubernetes-compatible deployments (Helm charts)
- Multi-cloud failover support

Longer-term: Commercial support, training, and enterprise integration.
```

---

### Additional Links (Paste in Devpost Form)

**Website/Project Link:**
```
https://github.com/ghostrelay
```

**Demo Video Link:**
```
https://youtube.com/watch?v=[video_id]
```

**Repository Link:**
```
https://github.com/[username]/ghostrelay
```

**Documentation:**
```
https://github.com/ghostrelay/blob/main/docs/getting-started.md
https://github.com/ghostrelay/blob/main/docs/architecture/README.md
```

---

### Built With (Checkboxes)

Select these on the form:
- ✅ Next.js / React
- ✅ Python / FastAPI
- ✅ PostgreSQL
- ✅ Docker
- ✅ TypeScript
- ✅ Cryptography (not on form, mention in description)
- ✅ Kiro (custom skill or note in description)

---

## Submission Steps

1. **Go to:** https://kiroween.devpost.com/
2. **Click:** "Submit a Project" or "Edit My Submission" (if already started)
3. **Fill:**
   - Project Title: "GhostRelay: Autonomous Resilience OS"
   - Tagline: "Local-first operations intelligence for internet outages"
   - Description: Paste the 487-word text above
   - Technology Stack: Paste the technologies list
   - Team: Add team members
   - Challenges: Paste the challenges section
   - Inspiration: Paste the inspiration section
   - Accomplishments: Paste the accomplishments
   - What's Next: Paste the roadmap
4. **Attach:**
   - GitHub repo link
   - Demo video link (YouTube)
   - Additional documentation links
5. **Review:** Check for typos, links work, no secrets visible
6. **Submit:** Click "Submit" before the deadline (Dec 4, 2026, 2:00 PM PT)

---

## Pro Tips

- **Paste all text at once** to avoid character limit issues
- **Test all links** before submitting (open each in a new tab)
- **No fancy formatting in description** (Devpost doesn't render markdown)
- **Keep video link accessible** (YouTube must not be "Private")
- **Double-check deadline:** 2026-12-04 2:00 PM PT
- **Backup your submission** (copy the form data before clicking Submit)

---

## Kiro Usage Write-Up

This goes in a separate document or as a note to judges. See `docs/KIRO_USAGE_WRITE_UP.md` for the full evidence-backed write-up.

**Brief version for Devpost (optional field):**

```
GhostRelay demonstrates deep Kiro integration:

1. **15 Specifications** (.kiro/specs/): Each major feature (FieldOps, TrustVault, 
   RelayNet, GhostMind, etc.) has requirements, design, and task lists.

2. **7 Custom Agents** (.kiro/agents/): Security reviewer, QA engineer, 
   infrastructure auditor, distributed-systems engineer, frontend engineer, 
   AI engineer, architecture reviewer. Each runs independent audits.

3. **6 Hooks** (.kiro/hooks/): Pre-commit secret scanning, post-task evidence 
   logging, pre-push audit log checks, TypeScript strict checks, Prettier 
   formatting, ESLint fixes.

4. **Property-Based Testing**: Vitest + fast-check (TypeScript), Hypothesis 
   (Python) on CRDT convergence, signature verification, event-log determinism.

5. **Evidence-Driven Decisions**: Steering files record tech stack validation 
   (npm registry, PyPI, Docker Hub). ADRs document architectural choices. 
   Test reports saved to docs/test-reports/.

6. **Kiro Steering**: .kiro/steering/architecture.md, tech.md, and testing.md 
   define constraints, validate dependencies, and enforce testing standards.

Evidence of all these is committed to .kiro/ and in docs/evidence/kiro-usage.md.
```

---

**Ready to submit?** Use the text above to fill the Devpost form. Good luck! 🚀
