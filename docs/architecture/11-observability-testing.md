# 11 — Observability and Testing Architecture

## 1. Observability

Local-first: observability data stays on the node and is queryable offline. OTLP export is optional and disabled by default.

```mermaid
flowchart LR
  APP["Modules / kernel"] --> OT["OpenTelemetry API (@opentelemetry/api 1.10)"]
  APP --> LOG["pino structured logs (redaction)"]
  OT --> SDK["Local SDK: in-process metric reader + span processor"]
  SDK --> RL[("metrics_rollup, spans ring buffer")]
  LOG --> LF[("rotating log files + ring buffer")]
  RL --> API["Local API /v1/observability"]
  LF --> API
  API --> CC["Command Center"]
  SDK -. optional, off by default .-> OTLP["OTLP exporter"]
  APP -->|"ledger events of operational interest"| LED["Ledger (not metrics)"]
```

### Signals (selected, normative names)

| Signal | Type | Meaning |
| --- | --- | --- |
| `gr.ledger.append.duration` | histogram | Time from command accept to durable commit |
| `gr.ledger.events.total` | counter | By type, by authz status |
| `gr.ledger.pending.size` | gauge | Buffered events waiting for deps/authority |
| `gr.ledger.quarantine.total` | counter | By reason |
| `gr.sync.lag.events` | gauge | Events known by peer but not local, per peer |
| `gr.sync.session.state` | gauge | Per peer state |
| `gr.projector.rewind.total` | counter | Rewinds due to late events |
| `gr.projector.rewind.depth` | histogram | Events refolded |
| `gr.outbox.depth` | gauge | By state |
| `gr.approval.latency` | histogram | Request to decision |
| `gr.inference.latency` | histogram | By model digest and priority |
| `gr.clock.skew.estimate` | gauge | Per peer, from handshake |
| `gr.node.mode` | gauge | Lifecycle and connectivity |

### Logging rules

- Structured JSON. Fields: `ts`, `level`, `node`, `module`, `traceId`, `eventId?`, `principal?`.
- Redaction list (keys, tokens, payloads of sensitive event types, prompts) enforced centrally. Tests assert that no private key material or session token appears in logs (security test ST-LOG-1).
- Logs are not part of the ledger. Security-relevant occurrences (equivocation, auth failures above threshold, integrity failures) are *also* ledger `evidence.*` events.

### Tracing

Spans for: command → event append → projection → effect; sync session; agent run; inference request. Trace context is propagated in-process and across peers as an *optional* `traceparent` frame field (not authenticated, for debugging only).

### Health and readiness

`GET /v1/health` (liveness), `GET /v1/ready` (storage open, ledger verified up to last K, projectors caught up), `GET /v1/status` (rich, authenticated). Each dependency reports `REAL|SIMULATED|EXPERIMENTAL` status plus `up|degraded|down`.

## 2. Testing architecture

```mermaid
flowchart TB
  subgraph Pyramid
    U["Unit (Vitest)<br/>pure functions, schemas, reducers"]
    PBT["Property-based (fast-check)<br/>laws in 13-correctness-properties.md"]
    INT["Integration (Vitest)<br/>real SQLite, real crypto, real Automerge"]
    SIM["Deterministic simulation (packages/sim)<br/>N virtual nodes, seeded faults"]
    E2E["End-to-end (Playwright + multi-process rig)"]
    PERF["Performance (vitest bench / tinybench, recorded hardware)"]
    SEC["Security (tamper fuzz, authz matrix, dependency + secret + SAST scans)"]
  end
  U --> PBT --> INT --> SIM --> E2E
  INT --> PERF
  INT --> SEC
```

### 2.1 Deterministic simulation harness (`packages/sim`)

Inspired by deterministic simulation testing. Runs N full-node cores in one process with:

- `VirtualClock` (per-node skew and drift injectable),
- `VirtualNetwork` (drop, duplicate, reorder, delay, partition, heal, corrupt),
- seeded `Rng` (`pure-rand` via fast-check),
- in-memory or temp SQLite storage,
- scripted or generated operation sequences (fast-check `commands` model-based testing).

Oracle checks after healing: all nodes have identical event sets, identical linearization, identical projection `state_hash`, identical Automerge heads/state per doc, and zero VALID events violating authorization. Failing seeds are saved as regression fixtures in `packages/sim/regressions/`.

### 2.2 Level definitions and ownership

| Level | Tooling | What it proves | Gate metric |
| --- | --- | --- | --- |
| Unit | Vitest 5.x | Local correctness | Line+branch coverage thresholds per package (set per phase gate) |
| Property | fast-check 4.x | Laws P-* hold across generated inputs | Each P-* has at least one property test, `numRuns >= 1000` in CI, seed printed on failure |
| Integration | Vitest | Real storage/crypto/automerge cooperation | All boundary contracts tested |
| Simulation | `packages/sim` | Convergence and recovery under faults | >= 500 distinct seeds per run in CI nightly, >= 50 on PR |
| E2E | Playwright 1.65 | User journeys across nodes | Journey list in `docs/acceptance-criteria.md` all green |
| Performance | tinybench via Vitest bench | Throughput/latency vs targets | Reported with hardware, no hard fail until baselines exist (Phase 1 sets baselines) |
| Security | see threat model | Controls work | All `ST-*` tests pass, zero critical/high unresolved findings |

### 2.3 Evidence rules

- CI uploads raw reports (JUnit, coverage, benchmark JSON, seeds) as artifacts. Selected reports are copied into `docs/test-reports/<date>-<suite>.txt` by `scripts/record-report.ts`, which refuses to write if the command did not run (records command, exit code, git SHA, Node version, OS, CPU model).
- No test report may be hand-edited.

### 2.4 Test data

- Event and chain generators (valid, tampered, forked, reordered, duplicated).
- Authority-history generators (grants, revocations, concurrent conflicts).
- Workflow graph generators (acyclic, bounded) with fault points.
- Fixture org with deterministic keys (test-only, clearly marked, never accepted by production org validation due to distinct `org` genesis tag).

### 2.5 Tooling versions

See `.kiro/steering/tech.md` for the validated version table.
