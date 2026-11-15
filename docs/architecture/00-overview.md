# 00 — System Context and Source-of-Truth Boundaries

Status: Design baseline v1 (2026-11-14). Capability status of everything here: `UNIMPLEMENTED` until marked in `docs/capability-matrix.md`.

## 1. Architectural invariants

These are the rules every module and spec must obey. Each has a numbered ADR.

| ID | Invariant | ADR |
| --- | --- | --- |
| INV-1 | Every auditable domain fact is a signed, hash-linked event in the **Ledger**. The Ledger is the only source of truth for facts, decisions, approvals and identity/authority. | 0002, 0003 |
| INV-2 | **Automerge** documents hold collaborative *content* only (free text, checklists bodies, runbook prose, annotations, layouts). They never hold authority, status transitions, approvals or anything requiring audit. | 0002, 0005 |
| INV-3 | Everything else is a **derived projection** (SQLite read models, search indexes, vector indexes, caches) that can be deleted and rebuilt from Ledger + Automerge + blobs. | 0002 |
| INV-4 | Each field of each entity has exactly one authority (Ledger, Automerge, or Telemetry store). The ownership table in section 4 is normative. | 0002 |
| INV-5 | No global consensus or leader. Nodes progress independently under partition. Conflicts are resolved by CRDT semantics or deterministic, ledger-recorded resolution rules. | 0004 |
| INV-6 | Authorization is a pure function of an event's causal past. Nothing is trusted because of the transport it arrived on. | 0007 |
| INV-7 | AI agents are principals with propose-only capabilities. Consequential actions need a signed human approval event. | 0012 |
| INV-8 | Wall clocks are untrusted hints. Ordering uses causality and Hybrid Logical Clocks. | 0008 |
| INV-9 | Side effects never execute from replay or projection rebuild. They execute only from the effect outbox, keyed for idempotency. | 0011 |
| INV-10 | Every capability is labeled `REAL`, `SIMULATED`, `EXPERIMENTAL` or `UNIMPLEMENTED`, in code, API metadata and UI. | steering |

## 2. System context (C4 level 1)

```mermaid
flowchart LR
  subgraph Org["Organization (one or more sites)"]
    Operator["Operator / SRE<br/>(Command Center)"]
    FieldWorker["Field worker<br/>(FieldOps, mobile)"]
    Admin["Org admin<br/>(holds root authority)"]
    Auditor["Auditor / investigator"]
  end
  GR["GhostRelay<br/>distributed local-first platform"]
  Sensors["Sensors, PLCs, services<br/>(telemetry sources)"]
  LocalAI["Local inference server<br/>(llama.cpp / Ollama)"]
  Cloud["Cloud services<br/>(optional, may be down)"]
  ExtSys["External systems<br/>(email, SMS, ticketing, webhooks)"]
  Operator --> GR
  FieldWorker --> GR
  Admin --> GR
  Auditor --> GR
  Sensors -- "MQTT / HTTP / file (SIMULATED in demo)" --> GR
  GR -- "OpenAI-compatible HTTP, loopback" --> LocalAI
  GR -. "optional relay / egress, approval-gated" .-> Cloud
  GR -. "effects, approval-gated" .-> ExtSys
```

## 3. Containers (C4 level 2)

```mermaid
flowchart TB
  subgraph Full["Full node (Node.js 26 LTS) — apps/node (ghostd)"]
    API["Local API<br/>Fastify + Zod, 127.0.0.1 by default"]
    Kernel["Ghost Kernel<br/>lifecycle, module host, projections, outbox"]
    TV["TrustVault<br/>identity, ledger, verification, evidence"]
    RN["RelayNet<br/>transports, sync, reconciliation"]
    Mods["Domain modules<br/>FieldOps, TwinForge, FlowEngine,<br/>GhostMind, Knowledge Hub,<br/>TimeMachine, Blackout Labs"]
    Edge["Edge Runtime<br/>inference supervisor, model registry"]
    DB[("SQLite WAL<br/>ledger + projections + docs + blobs index")]
    Blobs[("Blob store<br/>content-addressed files")]
    KeyStore["Key custody<br/>OS keystore / encrypted keyfile"]
  end
  subgraph Light["Light node (browser PWA) — apps/field-pwa"]
    LCore["Shared core (WASM Automerge,<br/>noble crypto, WebCrypto keys)"]
    IDB[("IndexedDB")]
  end
  CC["Command Center UI<br/>React + Vite, served by full node"]
  CLI["ghost CLI"]
  Inf["Inference server (separate process)"]
  Peer["Other nodes"]
  CC -- HTTPS/WS loopback or LAN --> API
  CLI --> API
  API --> Kernel
  Kernel --> TV
  Kernel --> Mods
  Kernel --> RN
  Kernel --> DB
  TV --> KeyStore
  Mods --> Edge
  Edge --> Inf
  Kernel --> Blobs
  RN <-- "TLS 1.3 sync / bundle files" --> Peer
  LCore --> IDB
  Light <-- "RelayNet over WSS or bundle" --> RN
```

Node classes:

| Class | Runtime | Holds | Role |
| --- | --- | --- | --- |
| Full node | Node.js 26 LTS | Full ledger, projections, docs, blobs, optional inference | Always-on site hub, laptops, edge boxes |
| Light node | Browser PWA | Scoped ledger subset (by capability), scoped docs | Field phones and tablets |
| Relay (optional) | Any host | Ciphertext bundles only, no keys | Store-and-forward across sites. Untrusted by design |

## 4. Authority ownership table (normative)

Hub-tier stores (ADR 0019) never appear in the Authority column below: PostgreSQL/pgvector, Redis, NATS JetStream, Mosquitto and S3 hold only derived, ephemeral or transport data.

| Data | Authority | Synced as | Notes |
| --- | --- | --- | --- |
| Org genesis, principals, devices, roles, grants, revocations | Ledger | Events | Root of trust |
| Task lifecycle (created, assigned, status transitions, completion, sign-off) | Ledger | Events | Statuses never stored in Automerge |
| Task description, notes, checklist item *text* | Automerge doc `task:<id>:body` | Signed change envelopes | Ledger records `doc.created` and checkpoints |
| Incident declaration, severity, state, timeline entries | Ledger | Events | Free-text narrative in Automerge doc `incident:<id>:notes` |
| Runbook / Knowledge article body | Automerge | Change envelopes | Publication (`kb.article.published` with heads hash) is a Ledger event |
| Twin definitions (kinds, entities, relationships) | Ledger | Events | Low rate, audited |
| Twin diagram layout, annotations | Automerge | Change envelopes | Non-authoritative presentation |
| Twin current state (derived from telemetry and rules) | Projection | Not synced (recomputed) | Alerts and state *transitions* of interest are Ledger events |
| Raw telemetry | Telemetry store (local, append-only, time-bucketed) | Not synced by default. Summaries and alerts only | Marked `simulated` where applicable |
| Workflow definitions | Ledger | Events | Versioned and immutable |
| Workflow instance progress | Ledger | Events | Owner-device emits step events |
| Approvals | Ledger | Events | Human principals only |
| Agent runs, proposals, tool calls (hashed) | Ledger | Events | Full prompts and outputs are blobs referenced by hash |
| Embeddings, FTS index, vector index | Projection | Not synced | Rebuilt per node and per model |
| Blobs (attachments, model files, evidence packs) | Content-addressed store | Want-list protocol | Referenced from Ledger by hash |
| Node health and presence | Ephemeral gossip | Not persisted as facts | Command Center shows last-seen with staleness |
| Metrics, logs, traces | Local observability store | Not synced by default | OTLP export optional |

## 5. Data-flow summary

```mermaid
flowchart LR
  UI["UI / CLI / SDK"] --> CMD["Command (validated, authorized)"]
  CMD --> L["Ledger append<br/>(sign, hash-link, persist)"]
  CMD --> A["Automerge change<br/>(sign envelope, persist)"]
  L --> P["Projectors<br/>(deterministic folds)"]
  A --> P
  P --> RM[("Read models")]
  L --> OB["Effect outbox"]
  OB --> FX["Effect executors<br/>(idempotent, approval-gated)"]
  L <--> SY["RelayNet sync"]
  A <--> SY
  SY <--> Peers["Peers"]
  RM --> UI
```

## 6. Module dependency rules

- `core-types` and `crypto` depend on nothing internal.
- `trustvault` depends on `crypto`, `core-types`.
- `kernel` depends on `trustvault`, `core-types` and defines the ports (`Storage`, `Clock`, `Transport`, `Inference`, `EffectExecutor`, `ModuleHost`).
- `relaynet` depends on `kernel` ports and `trustvault`.
- Domain modules (`fieldops`, `twinforge`, `flowengine`, `mind`, `knowledge`, `timemachine`, `blackout`) depend only on `kernel` ports, `trustvault` verification API, `core-types`. They never import each other. They interact through ledger events and kernel-brokered services.
- Apps depend on packages. Packages never depend on apps.
- **As built (2026-11-14, C-30):** `@ghostrelay/trust` (codec, canonical JSON) ← `@ghostrelay/kernel` (envelope, verification, causal authorization, projections, ADR 0021) ← `@ghostrelay/trustvault` (verified histories, evidence packs, separation of duties) ← domain modules (`@ghostrelay/fieldops`). `@ghostrelay/relaynet` depends on the kernel only. Domain modules never import RelayNet; transports reach them through ports such as FieldOps' `EvidenceStore` (C-31). Test code may use RelayNet as a dev dependency.
- Enforcement: `dependency-cruiser` rules in CI (task F-07 in `platform-foundation`).

## 7. Further reading

[01 Components](01-components.md) · [02 State and data boundaries](02-state-and-data-boundaries.md) · [03 Identity and authorization](03-identity-and-authorization.md) · [04 Lifecycle and sync](04-offline-lifecycle-and-sync.md) · [05 Data model](05-data-model.md) · [06 AI agents](06-ai-agents.md) · [07 Digital twin](07-digital-twin.md) · [08 Workflows](08-workflows.md) · [09 Edge](09-edge-runtime.md) · [10 Deployment](10-deployment.md) · [11 Observability and testing](11-observability-testing.md) · [12 Limitations](12-limitations.md) · [13 Correctness properties](13-correctness-properties.md)
