# Judges' Quick Start — 10-Minute GhostRelay Demo

> Run GhostRelay locally and see offline operation, cryptographic verification, and intelligent agents in action.

**Time estimate:** 10 minutes to running demo  
**Prerequisites:** Docker, Node 26+, pnpm, uv (or we install them)

---

## The 60-Second Pitch

**GhostRelay** is an Autonomous Resilience OS for teams operating critical infrastructure during internet outages. Every team member gets a local copy of the system, works fully offline, and syncs when networks heal. Everything is cryptographically signed and independently verifiable—no central authority decides the truth.

**Why it matters:**
- ✅ Offline-first: operations never stop when the internet goes down
- ✅ Verifiable: every decision is signed and can be audited
- ✅ Resilient: AI agents help diagnose problems, but humans approve critical actions
- ✅ Distributed: no single point of failure

---

## Part 1: Bootstrap (2 min)

### Quick Setup Script

If you have Docker, Node and pnpm:

```bash
git clone https://github.com/ghostrelay/ghostrelay.git
cd ghostrelay
pnpm bootstrap
pnpm infra:up postgres redis nats
pnpm db:migrate && pnpm infra:init
pnpm dev
```

Then skip to **Part 2** below.

### Troubleshooting Setup

If any tool is missing, we can install it on the fly:

```bash
# Check what you have
node --version pnpm --version docker --version uv --version

# Install missing tools
npm install -g pnpm@11                          # pnpm
curl -LsSf https://astral.sh/uv/install.sh | sh # uv
# Node: https://nodejs.org/
# Docker: https://www.docker.com/
```

After installing, re-run the bootstrap script above.

---

## Part 2: Open the App (1 min)

Once `pnpm dev` is running (you'll see `Next.js running on http://127.0.0.1:3000`):

**Open:** http://127.0.0.1:3000 in your browser

**Login:**
- Email: `demo@ghostrelay.local`
- Password: `demo` (or sign up new account)

You're in the **Command Center**. You'll see:
- **Status bar** (top): Connectivity mode, sync health, unsynced count
- **Left sidebar:** Navigation (Overview, Fleet, FieldOps, Twins, Workflows, Approvals, Audit, TimeMachine, Blackout Labs)
- **Main area:** Current screen (usually Overview with system health)

---

## Part 3: Offline Demo (3 min)

**Goal:** Show offline operation and sync.

### Step 1: Go Offline

1. Open **Dev Tools** (F12)
2. Go to **Network** tab
3. At the top, click the **Offline** checkbox
4. Notice the status bar turns 🔴 **Offline**

### Step 2: Create Work Offline

1. Click **FieldOps** in the sidebar
2. Click **Assets** → **New Asset**
3. Fill in:
   - Name: `Pump-A-01`
   - Location: `Building 2`
   - Kind: `Centrifugal Pump`
4. Click **Save**
5. Notice: **Unsynced: 1** badge appears (top-right)

### Step 3: Create Work Order

1. Click **Work Orders** → **New**
2. Fill in:
   - Title: `Emergency pump inspection`
   - Asset: `Pump-A-01` (search for it)
   - Priority: `High`
   - Due: Tomorrow
3. Click **Save**
4. Status shows: **Unsynced: 2** (the asset + work order)

### Step 4: Go Online & Sync

1. Dev Tools → Network → **Uncheck Offline**
2. Status bar changes to ✅ **Synced**
3. The unsynced count drops to 0
4. Watch the **Audit** tab: your creation events appear with green verification checkmarks

**What happened:**
- Changes were stored in browser IndexedDB (local storage)
- When you went online, RelayNet synced them to the hub
- The hub now has a copy of your events
- Both events are signed by your device key; anyone can verify them

---

## Part 4: Verify Evidence (2 min)

**Goal:** Show cryptographic verification (no hub needed).

### Step 1: Export Evidence

1. Click **Audit & Evidence** in the sidebar
2. Find the work order creation event (most recent)
3. Click the event row to expand
4. Click **Export Pack**
5. Download the `.bundle` file (encrypted evidence pack)

### Step 2: Verify Offline

(Demo only; full verification requires CLI)

In the same **Audit & Evidence** tab:
1. Click on the event row
2. Click **Verify**
3. You'll see: ✅ **VALID** (signature verified, device was authorized, no tampering)

**What this proves:**
- The event's Ed25519 signature is valid (cryptographically signed)
- The device that created it was authorized (enrolled in the workspace)
- No bytes have been modified since signing
- The timestamp and ordering are intact

Evidence packs can be sent to auditors/regulators; they verify offline without connecting to your infrastructure.

---

## Part 5: Digital Twin (2 min)

**Goal:** Show real-time telemetry, rules, and AI-assisted diagnosis.

### Step 1: View the Twin

1. Click **TwinForge** in the sidebar
2. You'll see a 3D/2D view of a demo warehouse (or switch to 2D if 3D is unavailable)
3. It shows pumps, tanks, sensors with live readings

### Step 2: Trigger an Alert

1. In the inspector panel (right), find a sensor (e.g., `pump-pressure`)
2. Notice its current reading and threshold
3. The demo auto-generates telemetry; watch for a **threshold crossed** alert
4. When a threshold triggers, an alert appears in the incident log

### Step 3: AI Diagnosis (Optional)

1. Click on the alert
2. Click **AI Diagnosis** (or similar button)
3. GhostMind agents analyze the readings and propose a diagnosis:
   - Observation: "Pressure exceeded threshold at 2:15 PM"
   - Hypothesis: "Pump bearing wear (gradual pressure rise detected)"
   - Recommendation: "Schedule maintenance in 24 hours"
4. Click **Approve** to create a work order

**What's happening:**
- Telemetry is **SIMULATED** for demo (every reading is synthetic, deterministic)
- Rules (thresholds, EWMA, CUSUM) fire when conditions match
- AI proposes actions; you approve with your device key signature
- Approvals are recorded as events on the ledger; they can be audited

---

## Part 6: Approval Workflow (1 min)

**Goal:** Show human-in-the-loop AI and approval gates.

### Step 1: Trigger Workflow

1. Click **Workflows** in the sidebar
2. Click **Templates** → find `Incident Response`
3. Click **Test Run**
4. The workflow executes; at the **Approval** step, it pauses

### Step 2: Approve with Attestation

1. You'll see a panel showing:
   - **What:** "Create work order for pump maintenance"
   - **Risk:** 🟡 Medium (mutates production state)
   - **Params hash:** (tamper-evident ID of this exact approval)
   - **Requester:** GhostMind agent
2. Click **Approve**
3. Your browser signs the approval with your device Ed25519 key
4. The workflow resumes; a work order is created

**What this ensures:**
- No agent can execute critical actions without approval
- Your device must authenticate (private key on your laptop/phone)
- The approval is timestamped and auditable
- Concurrent approvals/rejections resolve deterministically

---

## Part 7: Time-Travel Investigation (2 min)

**Goal:** Show historical replay and what-if scenarios.

### Step 1: Open TimeMachine

1. Click **TimeMachine** in the sidebar
2. You'll see a timeline of all events
3. Each event is color-coded by type (creation, approval, state change)

### Step 2: Rewind to a Past State

1. Drag the timeline slider to an earlier time (e.g., 5 minutes ago)
2. The main view updates to show what the system was like then
3. Click an event to see its details (signature, authorization, timestamp)

### Step 3: Create a Scenario (What-If)

1. Click **New Scenario** at the current time
2. Give it a name: `"If we hadn't approved that pump job"`
3. This creates a fork of the history
4. Run GhostMind agents on this scenario to see recommendations
5. Close the scenario; the main ledger is unchanged

**What's happening:**
- The ledger is append-only and deterministic
- Replaying events gives you the exact state at any point in time
- Scenarios are branches; they never touch the canonical ledger
- Useful for auditing ("what led to this failure?") and planning ("what if we did X?")

---

## Part 8: Security Verification (1 min)

**Goal:** Show tamper-evidence and offline authorization.

### Step 1: Offline Grant

1. Go back **Offline** (Dev Tools → Network → Offline)
2. Click **Settings** → **Devices**
3. You'll see your device (browser) with an Ed25519 public key fingerprint
4. Notice the grant status: **Authorized until [date]**
5. This grant was issued by an admin and is **cryptographically signed**

### Step 2: Approve While Offline

1. Create a simple workflow (Workflows → New)
2. Add an approval step
3. Go offline again
4. Test the workflow; when it reaches approval, approve it
5. Your approval event is **signed by your device key** and recorded locally
6. Go online; the approval syncs to the hub

**What this means:**
- Your device has an Ed25519 private key (stored securely, non-extractable by JavaScript)
- Offline authorizations are final (cannot be revoked retroactively)
- Online, you can be revoked (new approvals will be blocked)
- Causal ordering ensures the right decision wins in conflicts

---

## Q&A for Judges

### Q: How is this different from traditional ERP systems?

**A:** Traditional systems (SAP, Oracle) require a constant connection. GhostRelay works fully offline—field teams don't wait for the cloud. When offline, there's no "can't load the asset list"; it's already on your device. Changes sync later.

### Q: What if two teams make different decisions offline?

**A:** The system records **both decisions as separate events**. When they sync, you see the conflict and choose how to resolve it (approve one, merge them, or escalate to a human). Data is never silently lost.

### Q: How do you prevent tampering?

**A:** Every event is signed with Ed25519 and includes a SHA-256 hash. Modifying one byte breaks the signature. TrustVault verifies the entire chain; a fork or tampering is immediately detected.

### Q: Can AI agents execute actions?

**A:** No. Agents can only **propose**. Every T2 (team-impacting) action requires explicit human approval signed by the approver's device key. No agent can approve on behalf of a human.

### Q: What hardware is needed?

**A:** Any laptop, phone, or Raspberry Pi. The browser or Node.js runs the ledger. Edge nodes (LAN relay) are optional. The hub (cloud) is optional; the system works fully offline.

### Q: Is this production-ready?

**A:** The core (ledger, identity, sync, FieldOps, verification) is **REAL** and tested thoroughly (633 unit tests (416 TypeScript + 217 Python), 27 Playwright journeys (17 + 10), property tests at 20–1000 runs). Advanced features (GhostMind, Knowledge Hub) are **EXPERIMENTAL** (test-double models, not evaluated with real LLMs). Blackout Labs is **EXPERIMENTAL** (not tested on live infra). See [`docs/capability-matrix.md`](docs/capability-matrix.md) for full status.

### Q: What happens if the internet is out for a week?

**A:** Teams work normally, offline. All their work is stored locally. When connectivity returns (even a brief window), sync happens, and they're consistent with other teams.

### Q: How is this judged for Kiroween?

This project is evaluated on **Technological Implementation** (depth of Kiro use), **Design**, **Innovation**, and **Potential Impact**. See the submission write-up in [`docs/evidence/kiro-usage.md`](docs/evidence/kiro-usage.md).

---

## Explore Further

### Documentation

- **[Architecture Guide](ARCHITECTURE_GUIDE.md)** — 13 modules, data flow, cryptography
- **[Full Setup Guide](GETTING_STARTED.md)** — dev environment, troubleshooting, next steps
- **[Architecture Docs](docs/architecture/)** — invariants, state machines, testing strategy
- **[Threat Model](docs/security/threat-model.md)** — security properties, attack surface
- **[Test Evidence](docs/test-reports/)** — raw output from property tests and E2E runs
- **[Capability Matrix](docs/capability-matrix.md)** — what's REAL, SIMULATED, EXPERIMENTAL, UNIMPLEMENTED

### Code

- **Frontend:** `apps/web/src/` (Next.js, React 19, Tailwind 4)
- **Backend:** `services/api/` (FastAPI, PostgreSQL 18 + pgvector, SQLAlchemy)
- **Core:** `packages/kernel/` (ledger), `packages/relaynet/` (sync), `packages/fieldops/` (operations)
- **AI:** `packages/mind/` (LangGraph agents), `packages/knowledge/` (RAG)

### Decision Records

All architectural decisions are documented as ADRs in [`docs/adr/`](docs/adr/):

- **ADR 0003:** Signed causal ledger (why)
- **ADR 0004:** No distributed consensus (why Raft is not used)
- **ADR 0005:** Automerge signed envelopes (collaborative docs + signatures)
- **ADR 0006:** Cryptography (Ed25519, XChaCha20-Poly1305, JCS)
- **ADR 0020:** Identity and device trust
- **ADR 0027:** GhostMind (LangGraph agents)
- **ADR 0029:** TimeMachine (replay and scenarios)

---

## Feedback & Next Steps

- **Found a bug?** Open an issue on GitHub
- **Want to extend it?** See [`AGENTS.md`](AGENTS.md) for contribution guidelines
- **Want to run it at scale?** See [`docs/architecture/10-deployment.md`](docs/architecture/10-deployment.md)

---

**Thanks for trying GhostRelay! 🚀**

Built for Kiroween 2026 using **Kiro** (specs, steering, hooks, property-based tests, custom agents).
