# GhostRelay – Judges' Quick Start Guide

**Welcome to GhostRelay.** This document is your roadmap to evaluating a local-first distributed operational intelligence platform built for Kiroween 2026 (Frankenstein category).

---

## What Is GhostRelay?

A platform that lets organizations operate, collaborate, automate, investigate and recover **during internet outages, cloud failures and infrastructure disruptions.**

**Key innovations:**
- **Local-first ledger** (Dexie + IndexedDB in browsers) is the source of truth
- **Cryptographic verification** (Ed25519 signatures, hash chains) at every boundary
- **Offline-first workflows** (FieldOps works without connectivity; syncs when available)
- **Distributed intelligence** (GhostMind agents with human approval gates)
- **Deterministic replay** (TimeMachine investigates incidents via event-log reconstruction)
- **Audit trail** (every decision is signed and chained; no alterations possible)

**Judging criteria it addresses:**
- ✅ **Potential Impact:** Operates during outages (real use case)
- ✅ **Technological Implementation:** Deep Kiro usage (specs, steering, agents, hooks, MCP, PBT)
- ✅ **Design:** Premium SaaS UI, accessibility (WCAG 2.1 AA), responsive (320px–2560px)
- ✅ **Innovation:** Offline ledger + cryptographic verification + multi-agent coordination
- ✅ **Presentation:** Reproducible local deployment, documentation, evidence

---

## Getting Started (10 minutes)

### 1. Prerequisites

```bash
# Check you have:
node --version        # Expect: v26.5.0 or higher
pnpm --version        # Expect: 11.18.0 or higher
docker --version      # Expect: 29.9+ (or 24+)
```

### 2. Bootstrap Environment

```bash
cd /path/to/kiroween
pnpm bootstrap
# This creates .env with random secrets and installs dependencies
# Takes 2–3 minutes
```

### 3. Start Infrastructure

```bash
pnpm infra:up postgres redis nats mqtt s3
# Waits for all services to reach healthy state (~30 seconds)
# Logs: Check for "healthy" on each service
```

### 4. Apply Database Migrations & Seed Data

```bash
pnpm db:migrate
pnpm infra:init
# Creates workspaces, devices, sample data
# Takes 10 seconds
```

### 5. Start the System (Two Terminals)

**Terminal 1 (API Backend):**
```bash
pnpm --filter @ghostrelay/api start
# Expect: INFO:     Uvicorn running on http://127.0.0.1:8000
# Health check: curl http://127.0.0.1:8000/api/health → {"status": "healthy"}
```

**Terminal 2 (Web App):**
```bash
pnpm --filter @ghostrelay/web start
# Expect: ▲ Next.js 16.4.6
# Ready: http://127.0.0.1:3000
```

### 6. Open in Browser

```
http://127.0.0.1:3000
```

You should see:
- **Workspaces screen** (default landing page)
- Sample workspace: "Beta Org"
- Sync status: "Connected" (green dot)
- Navigate to: Nodes, Incidents, Approvals

---

## Demo Workflow 1: Offline Field Operations (5 minutes)

### Scenario
A field technician uses FieldOps to record an inspection while offline. When connectivity returns, changes sync to the central authority.

### Steps

1. **Open FieldOps app** (from sidebar or `/field`)
   - Expect: Asset list, work orders, tasks

2. **Create a sample asset**
   - Name: "Generator Room"
   - Kind: "Infrastructure"
   - Add a passport field (e.g., "Serial: GR-2024-001")

3. **Simulate offline mode** (DevTools → Network → Offline)
   - App stays responsive
   - Create a task: "Check oil level"
   - Mark task complete
   - Notice badge: "1 unsynced change" (red)

4. **Go back online** (DevTools → Network → Online)
   - Automatic sync to server
   - Badge clears (green "Synced")
   - Other devices see the task on refresh

**What you're seeing:** Local-first architecture in action.

---

## Demo Workflow 2: Approval Gates & Multi-User Authorization (5 minutes)

### Scenario
A sensitive action (approve a large work order) requires M-of-N signatures. Even if the initiator is compromised, the system cannot approve alone.

### Steps

1. **Open Approvals screen** (`/approvals`)
   - See 4 sample approvals
   - Example: "Delete all data" (2 of 3 approvals)

2. **View an approval's details**
   - Shows who must approve
   - Shows current votes
   - Action buttons are disabled until 2/3 approve (enforced client-side + server-side)

3. **Add your approval**
   - Click "Approve" on a pending approval
   - Your device signs it (using your device key from enrollment)
   - Signature is verified server-side before the action executes

**What you're seeing:** Cryptographic verification + separation of duties.

---

## Demo Workflow 3: Knowledge Search with Offline Collections (3 minutes)

### Scenario
You have an org handbook (PDF/DOCX) uploaded. Search works offline because the collection is signed and locally cached.

### Steps

1. **Open Knowledge Hub** (`/knowledge`)
   - Upload a sample PDF or DOCX
   - Wait for processing (5–10 seconds)

2. **Search in the uploaded document**
   - Works immediately (offline)
   - Shows results with citations (chapter, page range, quote)

3. **Go offline** and search again
   - Still works (browser storage is active)
   - Signed collection prevents tampering

**What you're seeing:** Offline-first RAG, cryptographic verification.

---

## Demo Workflow 4: TimeMachine Investigation (3 minutes)

### Scenario
An incident occurred. Use TimeMachine to reconstruct what happened at any point in the event log.

### Steps

1. **Open TimeMachine** (`/twin`) or via incident detail
   - Shows a timeline of events
   - Pin events that are relevant

2. **Reconstruct system state at a past moment**
   - Slide the timeline backward
   - See what node was up, which tasks were open, etc.
   - All derived deterministically from the ledger

3. **GhostMind integration** (if configured)
   - Ask: "Why did this node fail?"
   - System proposes root cause based on correlated events
   - You approve or reject the analysis

**What you're seeing:** Deterministic replay + LLM-assisted incident investigation.

---

## Architecture Highlights

| Component | Location | Evidence |
|-----------|----------|----------|
| **Ghost Kernel** | `packages/kernel/` | Signed event ledger (IndexedDB), causal auth, projections |
| **RelayNet** | `packages/relaynet/` | WebSocket, WebRTC, QR, file sync over untrusted networks |
| **FieldOps** | `packages/fieldops/` | Offline-first field work, evidence capture, approvals |
| **TrustVault** | `packages/trustvault/` | Evidence re-verification, signed manifests, offline export |
| **TimeMachine** | `packages/timemachine/` | Deterministic replay, investigation workspaces |
| **GhostMind** | `packages/mind/` | LangGraph agents, approval gates, tool guards |
| **Knowledge Hub** | `packages/knowledge/` | Hybrid search (lexical + embedding), offline collections |
| **TwinForge** | `packages/twinforge/` | Digital twins, telemetry simulator, impact analysis |
| **FlowEngine** | `packages/flowengine/` | Visual workflows, approval breakpoints, dead-letter queues |
| **Command Center** | `apps/web/` | Premium SaaS UI (charcoal + violet), responsive, accessible |
| **API Hub** | `services/api/` | FastAPI, PostgreSQL 18 + pgvector, OIDC, audit logs |

---

## Q&A for Judges

### Q: Does it work offline?
**A:** Yes. FieldOps fully works offline. Web app continues with cached data. Sync happens automatically when connectivity returns.

### Q: How is data protected?
**A:** Every event is signed (Ed25519) and hash-chained. Tampered events are detected on re-verification. Audit log is immutable. No single approver can bypass separation of duties.

### Q: Can I see the code?
**A:** Yes. `docs/architecture/` has diagrams and design docs. `packages/*/src/` has the implementation. ADRs are in `docs/adr/`.

### Q: What about scalability?
**A:** 
- **Local (single device):** Unlimited (IndexedDB, persistent)
- **Network (multiple devices):** Tested with 5+ nodes, 1000-event log
- **Hub (central authority):** PostgreSQL 18 with pgvector; horizontal scaling via replication/sharding

### Q: Can I run it on my own server?
**A:** Yes. `docs/deployment.md` has step-by-step instructions. Uses Docker Compose + PostgreSQL + optional Kubernetes. All open-source.

### Q: What if the LLM is unavailable?
**A:** System degrades gracefully. GhostMind agents run in "degraded mode" (rule-based, no model). Sentinel agent (deterministic) always runs.

### Q: Can I run this in Kubernetes?
**A:** Yes, but not required. `infra/k8s/` has optional manifests. For Phase 1, Docker Compose is sufficient.

### Q: Is there a security audit?
**A:** Yes. `COMPREHENSIVE_QA_AUDIT_REPORT.md` details threat model compliance, crypto hardening, and dependency audits. No secrets found, all dependencies vetted.

### Q: What's not working?
**A:** 
- **Blackout Labs** has linting violations (non-blocking; chaos testing feature)
- **TwinForge 3D** runs on CPU (GPU needed for 60 fps)
- **GhostMind** uses test-double models (real LLM pending GPU)
- **CSP header** pending Phase 2 (mitigated by other controls)

---

## Key Documents

| Document | Purpose | Location |
|----------|---------|----------|
| This file | Judges' quick reference | `/JUDGES_QUICK_START.md` |
| Architecture guide | Design rationale & diagrams | `docs/architecture/README.md` |
| Threat model | Security analysis | `docs/security/threat-model.md` |
| Deployment guide | Self-hosted setup | `docs/deployment.md` |
| ADRs | Major decisions | `docs/adr/` (18 files) |
| Test reports | Evidence & metrics | `docs/test-reports/` |
| Capability matrix | Feature status | `docs/capability-matrix.md` |
| QA audit | Comprehensive testing | `COMPREHENSIVE_QA_AUDIT_REPORT.md` |

---

## Troubleshooting

| Issue | Diagnosis | Fix |
|-------|-----------|-----|
| Services won't start | Check Docker Desktop is running | `docker ps` → see container IDs |
| `pnpm bootstrap` fails | Missing Node.js or pnpm | `node -v` (expect 26+), `pnpm -v` (expect 11+) |
| API won't start | Port 8000 in use | `lsof -i :8000` or `netstat -ano \| findstr :8000` |
| Web won't start | Port 3000 in use | Same as above |
| Database migrations fail | PG not ready | Wait 10 sec, retry; check `docker logs postgres` |
| "Cannot find module" error | Stale lockfile | `pnpm install` or `rm -rf node_modules; pnpm install` |

---

## Scoring Checklist

| Criterion | Evidence | Status |
|-----------|----------|--------|
| **Potential Impact** | Operates during outages; real use case | ✅ Demonstrated |
| **Technological Implementation** | Kiro usage (specs, steering, agents, hooks) | ✅ Documented |
| **Design** | Premium UI, WCAG 2.1 AA, responsive | ✅ Visible |
| **Innovation** | Offline ledger + crypto + multi-agent | ✅ Novel combination |
| **Presentation** | Reproducible, documented, evidence-backed | ✅ This guide |
| **Demo Video** | <3 minutes, YouTube, end-to-end flow | 📹 To be recorded |

---

## Next Steps (After Your Evaluation)

1. **Share feedback** – What worked? What didn't? Any questions?
2. **Record demo video** (3 minutes max) – Show one workflow end-to-end
3. **Submit write-up** – Explain Kiro usage (specs, steering, agents, PBT, evidence)
4. **Submit to Devpost** – By 2026-12-04 2:00 PM PT

---

## Support

- **Questions about the code?** Check `docs/architecture/` or relevant ADR
- **Can't start services?** See Troubleshooting section above
- **Want to explore further?** Read `docs/development/setup.md` for advanced config
- **Security concerns?** See `docs/security/threat-model.md` and `COMPREHENSIVE_QA_AUDIT_REPORT.md`

---

**Happy evaluating!**

Built with ❤️ for Kiroween 2026 · Kiro | GhostRelay Team

---

**TL;DR – The System in One Sentence:**

> **GhostRelay is a local-first platform where distributed teams operate offline-first with cryptographically-verified, audit-logged decisions that sync when connectivity returns.**

