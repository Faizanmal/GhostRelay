# Architecture Guide — GhostRelay Autonomous Resilience OS

> A comprehensive overview of GhostRelay's 13 modules, data flow, cryptographic layer, and design principles. For judges, architects and implementers.

**Table of Contents:**
1. [System Overview](#system-overview)
2. [The 13 Modules](#the-13-modules)
3. [Data Flow: Offline → Sync → Hub](#data-flow-offline--sync--hub)
4. [Cryptographic Layer](#cryptographic-layer)
5. [Design Principles](#design-principles)
6. [What Makes This Different](#what-makes-this-different)
7. [Reference](#reference)

---

## System Overview

GhostRelay is a **local-first distributed system** where every node (laptop, phone, edge server) is a first-class citizen. There is no central database that decides the truth; instead:

- **Each device maintains a signed ledger** of all events it witnesses (assets created, decisions made, approvals recorded).
- **Events are causally ordered** using Lamport clocks and wall-clock references, not global timestamps.
- **Nodes sync by exchanging events**, not by downloading state from a server.
- **Conflicts don't disappear.** When two teams make different decisions offline, the system records both and shows the conflict.
- **Everything is verifiable.** Any event can be independently checked for authenticity, ordering and authorization.

**Three deployment tiers:**

| Tier | Hardware | Purpose | Storage | Connectivity |
| --- | --- | --- | --- | --- |
| **Local** | Laptop, phone, Raspberry Pi | Daily operations, field work, local analysis | IndexedDB (browser) or SQLite (Node) | LAN, sneakernet, opportunistic WAN |
| **Edge** | Node.js server on a LAN or VPN | Local relay, durable log, real-time sync, local inference | PostgreSQL (optional), durable log | Primarily LAN; may bridge to cloud |
| **Hub** | Datacenter or cloud provider | Identity, cloud relay, compliance backup, ML inference, analytics | PostgreSQL 18 + pgvector, S3, NATS | Internet (assumed less reliable than field ops) |

**Offline operation is the norm:** a field team captures work orders, creates incidents, and completes tasks entirely offline. When connectivity returns, their ledger syncs to peers and the cloud. If a team can never reach the cloud, they still operate fully; the edge/hub just won't have that data.

---

## The 13 Modules

### 1. **Ghost Kernel** (Core Runtime)

**What:** The distributed, signed ledger engine that runs in the browser or Node.

**How:**
- Persistent storage on IndexedDB (browser) or SQLite (Node).
- Event append is **atomic**—either the event is fully persisted or it isn't; no partial writes.
- Events are **signed by the creating device** and **authorized by the ledger's current authorization state** (roles, device trust, revocation).
- Projections fold events into read models (e.g., "what is the status of this work order right now?").
- Snapshots and replay ensure **deterministic rebuilds** even after crashes.

**Key invariant:** Replay the ledger twice, get identical state. Applies locally and globally.

**Code:** [`packages/kernel`](packages/kernel/src/) · Tests: [`docs/test-reports/2026-11-14-kernel-tests.txt`](docs/test-reports/2026-11-14-kernel-tests.txt) (41 tests PASS)

**Status:** ✅ **REAL** — Signed envelopes, schema migration, IndexedDB contract, Automerge collaboration, causal authorization verified.

---

### 2. **RelayNet** (Transport and Sync)

**What:** A transport-independent sync protocol that works over any link: LAN WebSocket, WebRTC, file transfer, or sneakernet bundles.

**How:**
- **Session establishment:** Two nodes exchange Ed25519 public keys, derive a shared cipher key, seal every frame with XChaCha20-Poly1305.
- **Frontier exchange:** Instead of "give me everything," nodes send their frontier (the latest event ID from each device). Missing events are discovered and fetched.
- **Backpressure and retries:** Large transfers resume; dropped frames are retried with exponential backoff.
- **Deduplication:** The same event arriving via two paths is applied only once.
- **Portable bundles:** Offline teams export their ledger as a compressed, encrypted file. Another team imports it, and their ledger incorporates all new events.
- **Multi-hop relays:** A read-only relay can forward frames between peers without decrypting them (store-and-forward for unreliable networks).

**Transports available:**
- **WebSocket:** LAN or cloud relay (Node server on the edge or in the hub).
- **WebRTC data channel:** Direct peer-to-peer; manual offer/answer (manual pairing via code).
- **QR codes:** Animated or single-frame; pair two devices by scanning a QR shown on one phone with the camera on another.
- **File bundle:** Export ledger to a `.bundle` file; import on another device.

**Code:** [`packages/relaynet`](packages/relaynet/src/) · Tests: [`docs/test-reports/2026-11-14-relaynet-tests.txt`](docs/test-reports/2026-11-14-relaynet-tests.txt) (33 tests PASS) · E2E: [`docs/test-reports/2026-11-14-relaynet-e2e.txt`](docs/test-reports/2026-11-14-relaynet-e2e.txt) (3 journeys: LAN, WebRTC, offline bundle)

**Status:** ✅ **REAL** — All transports tested on this machine; physical devices not available. QR camera capture is EXPERIMENTAL (untested).

---

### 3. **TrustVault** (Verification, Audit, Evidence)

**What:** Cryptographic verification, evidence packs, audit trails and key custody.

**How:**
- **Re-verify everything:** Read a ledger, check every signature, verify the chain is unbroken, detect tampering.
- **RFC 6962 Merkle tree:** Checkpoint the ledger at regular intervals; create an append-only proof that future events extend the checkpoint.
- **Evidence packs:** Bundle a set of events with their signatures, Merkle proofs and custody records into a portable, encrypted package. Send to regulators or auditors; they verify offline without connecting to your infrastructure.
- **Key lifecycle:** Rotate device keys; detect compromised devices; revoke them and trigger an audit alert.
- **Audit history:** Every change to the authorization state (device enrolled, person granted a role, device revoked) is itself an event and is verifiable.

**CLI:** `ghost verify` command checks an evidence pack and reports VALID, INVALID, UNKNOWN-TRUST or REVOKED-DEVICE for each event.

**Code:** [`packages/trustvault`](packages/trustvault/src/) · Tests: [`docs/test-reports/2026-11-18-trustvault-tests.txt`](docs/test-reports/2026-11-18-trustvault-tests.txt) (40 tests PASS, 1000-run tampering property) · CLI: [`docs/test-reports/2026-11-18-trustvault-cli-smoke.txt`](docs/test-reports/2026-11-18-trustvault-cli-smoke.txt)

**Status:** ✅ **REAL** — Signed verification, Merkle trees, event tampering detection, key rotation verified. Web UI for evidence review is planned for Phase 6.

---

### 4. **FieldOps** (Daily Operations)

**What:** The day-to-day application layer: assets, work orders, tasks, inspections, incidents, evidence capture and approvals.

**How:**
- **Assets:** Record equipment, location, passport fields (model, serial, maintenance history). Link to 3D twins.
- **Work orders:** Create from incidents or manually; assign to a person or team; set priority and due date; track status.
- **Approvals with separation of duties:** A supervisor must approve a work order; a technician cannot approve their own work. Concurrent approve/reject resolves as "rejected" (deny-override).
- **Tasks:** Linked to work orders; block completion if a task is open.
- **Inspections:** Use versioned templates (checklist, number fields, text, dropdowns). Capture answers, photos and location. Recurring inspections auto-schedule.
- **Incidents:** Log with severity, transitions, linked work orders. Linked to twin faults.
- **Evidence:** Photos, documents, signatures stored locally first; deferred sync after reconnection; verified by SHA-256.
- **Offline:** A field team disconnected for a week still creates all of this. Changes sync when they reconnect.

**Code:** [`packages/fieldops`](packages/fieldops/src/) · Tests: [`docs/test-reports/2026-11-14-fieldops-tests.txt`](docs/test-reports/2026-11-14-fieldops-tests.txt) (3-replica convergence property, 25 runs; 40 offline acceptance tests PASS) · E2E: [`docs/test-reports/2026-11-14-fieldops-e2e.txt`](docs/test-reports/2026-11-14-fieldops-e2e.txt) (2 journeys: online and offline)

**Status:** ✅ **REAL** — All core features (assets, work orders, tasks, inspections, incidents, evidence, offline operation, concurrent approvals) verified on two Chromium instances.

---

### 5. **TwinForge** (3D Digital Twins)

**What:** Interactive 3D/2D representations of physical assets and systems. Visualize current state, track telemetry, run rules, analyze impact.

**How:**
- **Entity schema:** Define kinds of equipment (pump, tank, valve), their metrics (flow, pressure, temperature), dependencies (this pump feeds that tank).
- **3D/2D canvas:** Render a warehouse or facility in 3D (using Three.js / R3F) or fallback to 2D floor plan. Click to inspect an asset.
- **Simulated telemetry:** Generate realistic readings (normal, abnormal temperature spike, gradual degradation, disconnection, recovery). Deterministic replay so analysis is reproducible.
- **Rules engine:** Thresholds with hysteresis (don't flap on sensor jitter), EWMA spike detection, CUSUM drift detection, staleness (hasn't heard from a sensor in X minutes).
- **Alerts:** When a rule triggers, create a ledger event. Propose root-cause hypothesis and human-approved remediation (e.g., "schedule a maintenance visit").
- **Impact analysis:** Compute downstream dependencies. If pump A fails, which tanks are affected? Which flows?
- **History:** Replay the twin at any point in time. What was the state at 3 PM yesterday?

**Code:** [`packages/twinforge`](packages/twinforge/src/) · Tests: [`docs/test-reports/2026-11-15-twinforge-tests.txt`](docs/test-reports/2026-11-15-twinforge-tests.txt) (scenarios, rules, graph, replication; 25-run convergence property PASS) · E2E: [`docs/test-reports/2026-11-18-twinforge-e2e.txt`](docs/test-reports/2026-11-18-twinforge-e2e.txt) (3 journeys: 3D/2D, offline, perf probe)

**Status:** ✅ **REAL (simulated telemetry)** — All features verified on simulated data. No physical equipment is connected; every reading is synthetic. Rendered on SwiftShader (CPU GL) at 12–15 fps for 563 models; GPU measurement pending.

---

### 6. **FlowEngine** (Approval Workflows)

**What:** Visual, event-driven workflows with approval gates, retries, offline capability and crash safety.

**How:**
- **Graph schema:** Nodes are steps (HTTP call, approval, AI agent, manual task). Edges are dependencies. Validator checks for cycles, budget violations, approval dominance.
- **Approval gate:** Workflow pauses, shows the human what will happen (inputs, risk level, params hash), waits for approval or rejection. Only after explicit approval does the workflow proceed.
- **Retries and backoff:** If a cloud API times out, retry with exponential backoff (1s, 2s, 4s, ...). After N retries, move to dead-letter queue; human reviews and decides to retry, skip or abort.
- **Offline steps:** Some steps (write to local database, update a local field) work offline. Others (call an API) queue durably and resume when connectivity returns.
- **Crash safety:** Before executing a step, write `step.started` to the ledger. If the process crashes mid-execution, restart and replay from the checkpoint. Never duplicate effects.
- **Determinism:** The same workflow definition + same events always produce the same execution plan. Useful for auditing and what-if simulation.

**Code:** [`packages/flowengine`](packages/flowengine/src/) · Tests: [`docs/test-reports/2026-11-18-flowengine-tests.txt`](docs/test-reports/2026-11-18-flowengine-tests.txt) (40+ tests PASS: compile, determinism, retries, crash recovery) · E2E: [`docs/test-reports/2026-11-18-local-first-e2e.txt`](docs/test-reports/2026-11-18-local-first-e2e.txt) (visual designer, approval, test runs)

**Status:** ✅ **REAL** — Graph, approval gates, determinism, crash consistency verified. Triggers (manual, ledger event, threshold, schedule) work. AI connector tested with a fake server.

---

### 7. **GhostMind** (AI Agents)

**What:** Multi-agent orchestration using LangGraph, with human approval gates and strict tool permissions.

**How:**
- **Agents:** Sentinel (always available, no model), Archivist (search and retrieve), Forecaster (trend analysis), Guardian (prompt injection detection), Investigator (fault diagnosis), Strategist (recovery planning), Coordinator (resource allocation).
- **Workflow:** Agent runs, produces structured output (observation, hypothesis, recommendation). Human reviews and approves or rejects. No agent can execute an action without approval.
- **Tool permissions:** Each agent has a fixed list of allowed tools (read assets, search knowledge hub, propose a workflow). Attempts to call unauthorized tools are blocked.
- **Provider fallback:** Try local Ollama, then edge vLLM, then cloud (OpenAI-compatible or Anthropic). If all fail, degrade to Sentinel (rule-based fallback).
- **Budgets:** Per agent, per run: max steps, model calls, tokens, tool calls, wall time. Exceed a budget and the run aborts.
- **Test doubles:** Every model in tests is scripted, not a real LLM. Deterministic so analysis is reproducible.

**Code:** [`packages/mind`](packages/mind/src/) · Tests: [`docs/test-reports/2026-11-19-ghostmind-tests.txt`](docs/test-reports/2026-11-19-ghostmind-tests.txt) (33 tests PASS, 1000-run authorization property) · E2E: [`docs/test-reports/2026-11-19-ghostmind-e2e.txt`](docs/test-reports/2026-11-19-ghostmind-e2e.txt) (equipment incident investigation journey)

**Status:** 🧪 **EXPERIMENTAL** — LangGraph orchestration, authorization, tool permissions, injection resistance verified with test-double models. No real LLM evaluated. GPU needed for quality evaluation.

---

### 8. **Knowledge Hub** (Organizational RAG)

**What:** A retrieval-augmented generation system that runs locally on each node. Upload PDFs, documents, policies; ask questions; get answers with citations.

**How:**
- **Indexing:** Parse PDFs (pypdf), documents (defusedxml for DOCX), CSVs. Chunk by paragraph. Embed with a chosen model (default: lexical hashing; opt-in: OpenAI-compatible).
- **Retrieval:** User query → embed → search PostgreSQL pgvector (nodes) or in-memory (browser). Return top K chunks with relevance scores.
- **RAG:** Pass retrieved chunks to the LLM. LLM generates an answer citing sources. If sources are insufficient, LLM says "I don't have enough context."
- **Local first:** All indexing happens on the node where you upload the document. If you're offline, search is local (lexical only). When you reconnect, hub can re-embed with a shared model.

**Code:** [`packages/knowledge`](packages/knowledge/src/) · Tests: [`docs/test-reports/2026-11-19-knowledge-tests-kh.txt`](docs/test-reports/2026-11-19-knowledge-tests-kh.txt) (24 tests PASS, offline client) · E2E: [`docs/test-reports/2026-11-19-knowledge-e2e-run3.txt`](docs/test-reports/2026-11-19-knowledge-e2e-run3.txt) (upload, search, retrieval)

**Status:** 🧪 **EXPERIMENTAL** — Lexical search verified. Embedding and semantic retrieval not yet evaluated with a real model.

---

### 9. **TimeMachine** (Historical Replay & What-If)

**What:** Deterministic replay of the ledger, forks for scenario analysis, causal graphs and investigation workspaces.

**How:**
- **Replay:** Choose a point in time (Lamport clock, HLC, wall-clock reference, causal cut). Replay all events up to that point. Get the exact state the system was in then.
- **Snapshots:** Checkpoint the state at a cut. Reopen from that snapshot; replay is instant.
- **Scenario forks:** Branch from a cut, apply synthetic events (hypothetical), run replay. This fork never touches the canonical ledger; it's a sandbox.
- **Investigation workspace:** Pin events, add notes, run GhostMind agents to diagnose. Save findings. Export and import with digest verification.
- **Causal graphs:** Trace the chain of events that led to a failure. What was the root cause? Which decisions triggered it?

**Code:** [`packages/timemachine`](packages/timemachine/src/) · Tests: [`docs/test-reports/2026-11-19-timemachine-tests.txt`](docs/test-reports/2026-11-19-timemachine-tests.txt) (41 tests PASS, 100+ run replay determinism property) · E2E: [`docs/test-reports/2026-11-19-timemachine-e2e.txt`](docs/test-reports/2026-11-19-timemachine-e2e.txt) (timeline, scenarios, investigation)

**Status:** ✅ **REAL** — Deterministic replay, snapshots, scenarios, causal graphs, investigation workspaces, GhostMind integration (with test-double model) verified.

---

### 10. **Blackout Labs** (Controlled Chaos Testing)

**What:** Run controlled, reversible faults against your system in a scoped, observed environment.

**How:**
- **Fault definitions:** Network partition (drop 50% of messages), clock skew (jump forward 1 hour), process crash (kill and restart), storage failure (corrupt a record).
- **Scope:** Experiments run only within a declared target (a subset of devices, services, time window). Outside scope, the system is untouched.
- **Observation:** Collect metrics during the fault (latency, error rate, inconsistencies detected).
- **Rollback:** After the experiment, restore baseline state and run a validation check.
- **Safety:** A timeout or assertion failure aborts the experiment and rolls back immediately.

**Code:** [`packages/blackout`](packages/blackout/src/), UI at `/lab` · ADR 0030.

**Status:** 🧪 **EXPERIMENTAL**: the watchdog removes faults; restoration is verified by a convergence probe; abort works. Experiments run on real kernels and RelayNet sessions over a SIMULATED in-memory network. Clock, inference and sensor faults, signed run events and the T3 approval path for non-lab nodes are not built.

---

### 11. **Command Center** (Operations UI)

**What:** Web-based operational dashboard for fleet health, incidents, twins, workflows, approvals and evidence.

**Where:** `apps/web` (Next.js, React 19, Tailwind 4).

**Sections:**
- **Overview:** System health at a glance (connectivity, nodes online, unsynced events, pending approvals).
- **Fleet & Sync:** Per-device status (online/offline), last sync time, lag, unsynced count.
- **Incidents:** Log, severity, impact analysis, linked work orders.
- **TwinForge:** 3D/2D canvas, live readings, rules, alert history, impact.
- **Workflows:** Template gallery, execution visualization, approval queue.
- **Approvals:** Show incoming decisions with risk level, params hash, requester, what will happen. Approve or reject with attestation.
- **Agents:** GhostMind run history, findings, budget usage.
- **Audit & Evidence:** Events with signature verification status, evidence pack export, offline verification.
- **TimeMachine:** Replay timeline, causal graph, scenarios, investigation notes.
- **Blackout Labs:** Experiment gallery, running test, results, rollback button.
- **Settings & Identity:** Workspace, members, roles, device enrollment, trust inspector.

**Code:** [`apps/web`](apps/web/src/) · Tests: Integration and E2E via Playwright; each module has journeys. E2E runners save output to `docs/test-reports/`.

**Status:** ✅ **REAL** (core screens); 🧪 **EXPERIMENTAL** (some screens incomplete). Accessibility audit pending.

---

### 12. **Edge Runtime** (Local Compute & Inference)

**What:** A Node.js server on the LAN that handles local inference, caching, and persistent sync coordination.

**How:**
- Runs inference models locally (via Ollama or vLLM) for fast, offline GhostMind and Knowledge Hub.
- Acts as a WebSocket relay for browsers to sync with each other and the hub.
- Maintains a durable ledger log on disk.
- Coordinates which team members are on the LAN and routes messages between them.

**Status:** 📋 **UNIMPLEMENTED** — Server framework in place (Node.js); inference integration pending.

---

### 13. **Ghost SDK** (Extensibility)

**What:** Public APIs and hooks for plugins and custom extensions.

**How:**
- Agents can be added by writing a simple function that takes observations, returns recommendations.
- Transports can be added (e.g., a custom proprietary mesh protocol).
- Rules can be added to twins.
- Tools can be added to GhostMind agents.
- All plugins run with declared permissions and are sandboxed by role.

**Status:** 📋 **UNIMPLEMENTED** — Core extensibility model designed (ADR 0012); plug-in framework pending.

---

## Data Flow: Offline → Sync → Hub

### Scenario: A field technician creates a work order offline.

```
1. Technician on a jobsite (no Wi-Fi)
   ├─ Opens the browser app on a phone
   ├─ Creates a work order: "Fix pump A, priority high, due tomorrow"
   └─ The app writes a signed event to the local ledger (IndexedDB)
      └─ Event: { type: "workorder.created", id, details, deviceId, signature, timestamp }

2. Technician moves to a nearby van with a laptop running the edge node
   ├─ Phones's browser connects via WebRTC (manual pairing via code)
   ├─ RelayNet frontier exchange happens
   │  ├─ Phone says: "I have events up to Lamport clock 42 from device X"
   │  └─ Laptop says: "I have up to clock 50 from device Y"
   ├─ They exchange missing events (deduplicated, out-of-order buffering)
   └─ Both now have the full ledger; phone ↔ laptop converged

3. Technician connects the laptop to the site Wi-Fi
   ├─ Laptop connects to the hub (over WebSocket, TLS)
   ├─ Hub sees: a workspace, an identity (the technician), a device (the laptop)
   ├─ Hub and laptop do frontier exchange
   ├─ Hub records the work order in its own ledger (a copy)
   ├─ Hub stores evidence files (photos) in S3
   ├─ Hub publishes events to NATS (subscribed by other nodes, bots, the CLI)
   └─ Hub triggers a workflow: "New work order, notify supervisor"

4. Meanwhile, a supervisor on a desktop sees a notification
   ├─ Opens Command Center
   ├─ Sees the new work order and two pending approvals
   ├─ Clicks "Approve"
   ├─ Supervisor's browser creates an approval event (signed by supervisor's device key)
   ├─ Approval syncs to the hub and back to the technician's phone via RelayNet
   └─ All nodes now show the work order as approved

5. If the technician and supervisor were on completely different networks (no hub)
   ├─ The technician exports a `.bundle` file (encrypted, compressed ledger)
   ├─ Files are shared via USB, email, or cloud file storage (not by GhostRelay)
   ├─ The supervisor downloads and imports the `.bundle`
   ├─ Both now have the work order; the system shows "shared with 1 peer" for each event
   └─ If the supervisor makes an edit, they export a new `.bundle` and send it back
```

### Invariant: Deterministic Merge

Regardless of which path the data took (direct sync, relay, sneakernet), the final state is the same:

- Same set of events ✅
- Same causal order (Lamport clock) ✅
- Same authorization state (who has what permissions) ✅
- Same projections (current work order status) ✅
- Same signatures and verification status ✅

If a path is unavailable or slow, operations don't block—they proceed locally and sync later.

---

## Cryptographic Layer

### Signing and Verification

**Every event is signed:**

```json
{
  "id": "task.assigned-7f8c...",
  "type": "task.assigned",
  "payload": {
    "taskId": "T-001",
    "assignedTo": "alice",
    "dueDate": "2026-12-02"
  },
  "deviceId": "device-alice-laptop",
  "timestamp": 1700000000000,
  "lamportClock": 123,
  "signatures": {
    "device-alice-laptop": "..."  // Ed25519 signature
  }
}
```

**Verification steps:**
1. Reconstruct the event exactly (JCS canonicalization, deterministic JSON).
2. Hash the payload (SHA-256).
3. Verify the Ed25519 signature against the device's public key.
4. Check that the device is authorized: not revoked, not suspended, not lease-expired.
5. Check the authorization rule: does this device (and person) have permission to create this event?

**Property:** Modifying any byte of the event breaks the signature. The signature and ID cannot be forged without access to the device's private key.

### Key Custody

**Device keys live in:**
- **Browser:** WebCrypto non-extractable keys stored in IndexedDB (high security) or software backup (lower security, still encrypted).
- **Node.js:** Keyfile on disk (encrypted with a passphrase) or OS keystore (macOS Keychain, Linux secret-service).
- **Hardware:** TPM 2.0, Secure Enclave, YubiKey (not yet implemented; recommended).

### Transport Security

**RelayNet frames are sealed:**
```
1. Two nodes agree on a shared cipher key (X25519 ECDH).
2. Each frame is encrypted: XChaCha20-Poly1305 (AEAD, 256-bit).
3. Recipient decrypts and verifies the authentication tag.
4. MITM attempting to forge or modify a frame fails at verification.
```

**TLS for hub connectivity:**
- Browsers connect via `wss://` (WebSocket Secure).
- Nodes verify the hub's certificate.
- Credential tokens are stored in memory (browser) or as env variables (Node), never in localStorage.

### Offline Authorization

**Scenario:** A technician is offline for a week. Can they still execute approvals?

**Solution:** Signed revocation lists + offline grants.

```
1. Before going offline, the technician's device downloads a signed grant:
   "You (device-alice-laptop) can approve work orders for site-X 
    until 2026-12-15, issued by supervisor on 2026-11-30"
2. The grant is signed by the supervisor's device key.
3. Offline, the technician approves a work order.
4. The approval event includes the grant ID and a signature by the technician's key.
5. Any device can later verify: "Is the grant still valid? 
   (check the grant's issue date and expiry, was the supervisor trusted then?)"
   If the supervisor was revoked after issuing the grant, the approval still holds 
   (causal ordering—the grant was issued in the past, before the revocation).
```

**Property:** Offline authorizations are **final**. They can't be revoked retroactively. But new approvals after revocation will be caught when you reconnect.

### Evidence Packs (RFC 6962 Merkle Trees)

**Use case:** Export a set of events (e.g., all work orders completed in Q4) to an auditor. The auditor verifies them offline, without connecting to your infrastructure.

**How:**
1. Select events to export (e.g., events 1–1000).
2. Compute an RFC 6962 Merkle tree over their hashes.
3. Create a checkpoint: `tree hash` + `leaf count` + `checkpoint ID`.
4. Sign the checkpoint with the workspace authority key.
5. Bundle: events + signatures + tree + checkpoint + verifier instructions.
6. Recipient: verifies every event signature, reconstructs the tree, checks the checkpoint signature. If all pass, the evidence is VALID.

**Property:** Tamper-evident. Modifying one event changes its hash, breaks the tree, invalidates the checkpoint signature. Auditor detects the tampering.

---

## Design Principles

### 1. Offline First

Connectivity is a feature, not a requirement. A node works fully offline and syncs when possible. No "can't work without the cloud."

### 2. No Global Consensus

Distributed consensus (Raft, Paxos, Tendermint) requires a quorum and blocks until consensus is reached. GhostRelay doesn't. Nodes make local decisions, sync, and conflicts are resolved by **deterministic rules or human choice**—never silently overwritten.

### 3. Conflicts Are Visible

When two teams decide different things offline, the system records both decisions as separate events, shows the conflict to users, and lets them choose which one to adopt (or merge).

### 4. Everything is Auditable

State changes are events; events are signed; signatures are verifiable. Export an evidence pack and prove what happened without connecting to anything.

### 5. AI Is Advisory

Agents propose actions. Humans approve (or reject) them. No agent can execute without explicit human sign-off. No agent can approve on behalf of a human.

### 6. Local Projections, Not Remote State

Each node computes its own read models (current work order status, incident severity) by folding the ledger. No "fetch the status from the server." The server can't go down and make you lose visibility.

### 7. Chaos Testing Is Built In

Controlled faults (network partition, clock skew, process crash) run safely in scope, with rollbacks. Find weak points and validate recovery before they happen in production.

---

## What Makes This Different

### vs. Traditional ERP/CMMS (SAP, Oracle, Maximo)

| Aspect | Traditional | GhostRelay |
| --- | --- | --- |
| **Offline** | Requires VPN + sync later | Full offline operation, local-first |
| **Conflicts** | Last-write-wins (data loss) | Conflict visibility + human choice |
| **Auditing** | Centralized audit log (deletable by admin) | Signed, immutable event ledger |
| **Network outage** | System unusable | Full operation continues |
| **On-premises** | Possible but rare; requires IT | Native; edge servers on LAN |

### vs. Cloud-Native Platforms (Salesforce, Datadog)

| Aspect | Cloud-Native | GhostRelay |
| --- | --- | --- |
| **Data location** | Vendor's datacenter | Your device, your edge, optionally your hub |
| **Latency** | 100ms+ round-trip | 1-10ms local |
| **Offline** | None | Full |
| **Outage resilience** | Down when cloud is down | Continues offline, syncs later |
| **Verifiable audits** | Trust the vendor | Cryptographic proof |

### vs. Event Sourcing Frameworks (Axon, Eventstoredb)

| Aspect | Event Sourcing | GhostRelay |
| --- | --- | --- |
| **Scope** | Backend coordination | Full stack: browser, edge, hub |
| **Cryptography** | Optional, bolted-on | Built-in; every event signed |
| **Offline** | Not designed for it | First-class feature |
| **Conflict resolution** | Saga pattern (complex) | CRDT + deterministic rules |

---

## Reference

### Key Documents

- **Architecture Overview:** [`docs/architecture/00-overview.md`](docs/architecture/00-overview.md)
- **Components & Interfaces:** [`docs/architecture/01-components.md`](docs/architecture/01-components.md)
- **Data Model & State:** [`docs/architecture/02-state-and-data-boundaries.md`](docs/architecture/02-state-and-data-boundaries.md)
- **Identity & Authorization:** [`docs/architecture/03-identity-and-authorization.md`](docs/architecture/03-identity-and-authorization.md)
- **Offline & Sync:** [`docs/architecture/04-offline-lifecycle-and-sync.md`](docs/architecture/04-offline-lifecycle-and-sync.md)
- **Cryptography:** [`docs/architecture/06-ai-agents.md`](docs/architecture/06-ai-agents.md) (also see ADR 0006)
- **Threat Model:** [`docs/security/threat-model.md`](docs/security/threat-model.md)

### ADRs (Architecture Decision Records)

- **ADR 0001:** Toolchain (Node 26, TypeScript 6, Turborepo, pnpm)
- **ADR 0002:** Source of truth boundaries (ledger as single source)
- **ADR 0003:** Signed causal ledger (why not vector clocks, why Lamport + wall-clock)
- **ADR 0004:** No distributed consensus (why Raft is not used)
- **ADR 0005:** Automerge signed envelopes (collaborative docs + cryptography)
- **ADR 0006:** Crypto and canonical encoding (JCS, Ed25519, XChaCha20-Poly1305)
- **ADR 0020:** Identity, tenancy and device trust
- **ADR 0021:** Ghost Kernel browser runtime
- **ADR 0022:** RelayNet transports
- **ADR 0026:** TrustVault evidence and key lifecycle
- **ADR 0027:** GhostMind (LangGraph agents)
- **ADR 0028:** Knowledge Hub (RAG)
- **ADR 0029:** TimeMachine (replay and scenarios)

Full list: [`docs/adr/`](docs/adr/)

### Test Evidence

All major capabilities are tested. Raw output is in [`docs/test-reports/`](docs/test-reports/):

- **Ledger & verification:** `2026-11-14-kernel-tests.txt`, `2026-11-18-trustvault-tests.txt` (1000-run tampering property)
- **Sync:** `2026-11-14-relaynet-tests.txt`, `2026-11-14-relaynet-e2e.txt` (3 journeys)
- **FieldOps:** `2026-11-14-fieldops-tests.txt` (25-run convergence), `2026-11-14-fieldops-e2e.txt`
- **Twins:** `2026-11-15-twinforge-tests.txt` (500-run property), `2026-11-18-twinforge-e2e.txt`
- **Workflows:** `2026-11-18-flowengine-tests.txt` (40+ tests, crash recovery)
- **Agents:** `2026-11-19-ghostmind-tests.txt` (1000-run auth property), `2026-11-19-ghostmind-e2e.txt`
- **TimeMachine:** `2026-11-19-timemachine-tests.txt` (100+ run determinism property)

No metrics or screenshots are shown without raw test output backing them.

---

**Next:** [🚀 GETTING_STARTED.md](GETTING_STARTED.md) — set up your local environment in 10 minutes.
