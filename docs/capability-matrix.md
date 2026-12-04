# Capability Matrix

Labels: `REAL`, `SIMULATED`, `EXPERIMENTAL`, `UNIMPLEMENTED`. Update with every change. Do not mark `REAL` without linked test evidence in `docs/test-reports/`.

Last updated: 2026-12-03 (acceptance audit: Blackout Labs lab, ADR 0030; CSP and auth rate limits, ADR 0031). Earlier: 2026-11-19 (Command Center design system; TimeMachine, ADR 0029). Earlier: 2026-11-19 (GhostMind, ADR 0027). Earlier: 2026-11-18 (TrustVault evidence and key lifecycle, ADR 0026; TwinForge and FlowEngine browser verification). Earlier: 2026-11-14 (FieldOps, ADR 0023; TrustVault verification services; RelayNet file sync RN-08).

## RelayNet (ADR 0022)

Evidence:
- `docs/test-reports/2026-11-14-relaynet-tests.txt` (25 vitest tests, Node)
- `docs/test-reports/2026-11-14-relaynet-e2e.txt` (Playwright, isolated Chromium contexts on one machine)
- `docs/test-reports/2026-11-14-relaynet-tests-rn08.txt` (33 tests after file sync, the C-29 codec fix and the C-32 shared marker)

No physical devices were available, so phones, other laptops and real camera scanning are untested.

| Capability | Requires | Status | Evidence / notes |
| --- | --- | --- | --- |
| Authenticated sessions (X25519 + Ed25519 transcript signatures, sealed XChaCha20-Poly1305 frames), membership checks, membership proofs | any live link | REAL | `session.test.ts`: MITM key swap, strangers, removed devices, quarantine |
| Ledger sync: frontier exchange, batches, ACKs, retries with backoff, WANT-based dependency recovery, dedup, backpressure, resumable after link loss | any live link | REAL | `sync.test.ts`: 4 replicas, partitions, drop/dup/reorder/corrupt, property (20 runs) |
| Multi-hop store-and-forward through read-only relays | any live link | REAL | `sync.test.ts`, e2e (A→B→C over WebRTC) |
| Edge node (Node): durable log, WebSocket server, reconnect, `/status` | LAN (or same machine) | REAL | `edge.test.ts` (restart), e2e (browsers through edge node, restart) |
| Cloud relay | Internet | EXPERIMENTAL | Same program as the edge node with `GR_EDGE_MODE=cloud`. Never deployed. Needs TLS (wss://) in front |
| LAN discovery (UDP multicast beacons between edge nodes) | LAN | REAL | `edge.test.ts` on this host (loopback multicast). Not tested across two machines |
| WebRTC data channel with manual offer/answer codes, no STUN/TURN | same machine or LAN, manual pairing | REAL (same machine) | e2e: host candidates only, every non-127.0.0.1 request blocked. Not tested across a LAN |
| Encrypted portable bundles (key code or passphrase, signed, bounded decompression) | none (file), manual pairing | REAL | `bundle.test.ts` (bit flips, truncation, bombs, forged signature), e2e under browser offline mode |
| Single and animated multi-frame QR | optical, manual pairing | REAL (rendered pixels) | `qr.test.ts` (qrcode → pixels → jsQR), e2e (screenshots of the animated QR decoded in another context, offline mode). Camera scanning is implemented but untested (no camera); it was blocked by `Permissions-Policy: camera=()` until C-33 |
| Transport dashboard (connections, queued and in-flight events, transfers, conflicts, device status) | none | REAL | e2e assertions on the Sync status tab |
| Deferred file (blob) sync: BLOB_WANT/BLOB/BLOB_ACK, chunked, SHA-256 verified on completion, retried after loss, multi-hop through relays and the edge node (durable file store) | any live link | REAL | `blobs.test.ts`: offline capture then reconnect, read-only relay with drops/duplicates and a link kill, lying sender rejected then honest peer, edge node over WebSocket; FieldOps e2e (photo arrives after WebRTC reconnect). Bundles and QR do not carry files |
| "Not yet shared" marker: local events covered by an authenticated peer's frontier are marked shared | any live link | REAL | `blobs.test.ts`, FieldOps e2e (summary returns to "confirmed"). A member could falsely claim to hold events and hide the marker (C-32) |
| Sealed frames of any size up to `maxFrameBytes` | any live link | REAL | `bulk-codec.test.ts`, regression for C-29 (fails on the old codec: `2026-11-14-relaynet-c29-regression-before-fix.txt`) |
| Automerge document sync, light-node scope enforcement | | UNIMPLEMENTED | relaynet tasks RN-07, RN-12 |

## FieldOps (ADR 0023)

Evidence:
- `docs/test-reports/2026-11-14-fieldops-tests.txt` (vitest: three-replica workflow over RelayNet loopback sessions, convergence property with 25 runs, domain unit tests)
- `docs/test-reports/2026-11-14-fieldops-e2e.txt` (Playwright: two isolated Chromium contexts with every non-127.0.0.1 request blocked, plus a 390 px phone viewport check)

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Asset register, search (id, name, kind, passport fields) and filters (site, status, kind) | REAL | workflow test, e2e |
| Equipment passport per field with conflict display and resolution | REAL | workflow test (concurrent location values), e2e |
| Asset QR labels (`GRASSET1`) and identification from a photo or screenshot of the label | REAL | e2e: label rendered in one browser, decoded in the other. Live camera scanning: EXPERIMENTAL, untested (no camera) |
| Work orders: creation (also from incidents and failed inspections), assignment to a person and team, priority, due day, filters, status machine with rejected-transition log | REAL | workflow and property tests, e2e |
| Approvals with separation of duties (command layer and projection), deny-overrides for concurrent rejection | REAL | workflow test (concurrent approve/reject on partitioned replicas), property test (forged approvals), e2e |
| Tasks linked to work orders, progress, completion blocked while tasks are open | REAL | workflow test |
| Inspection templates (versioned, check/number/text/choice, required items), checklist answers validated per item, conflicts block close-out | REAL | workflow and property tests, e2e |
| Recurring inspections computed locally, due list, scheduling, calendar | REAL | workflow test (next due after close), e2e (due list). Computed per device, not stored |
| Incidents with log, severity, transitions and linked work orders | REAL | workflow test |
| Shift handovers with open items and acknowledgement by someone other than the author | REAL | workflow test |
| Teams with observed-remove membership, "My work" | REAL | property test (concurrent add vs remove), workflow test |
| Operational calendar (week and month) | REAL | workflow test of `calendar()`. UI rendering covered by the phone viewport check only |
| Comments and TrustVault-verified activity history, signed evidence pack export | REAL | workflow test (pack verifies offline, tampered file detected), e2e |
| Evidence capture stored locally first, deferred file sync, per-file state (waiting / verified / shared with N peers) | REAL | workflow test (files reach both peers after reconnection), e2e (photo verified on the supervisor's browser after WebRTC reconnect). `<input capture>` opens the camera only on devices that support it; untested on a phone |
| Offline operation after admission, unsynced marker per record and summary | REAL | workflow test (partitioned replica), e2e (browser offline mode for the field work) |
| Field users limited to work orders assigned to them or their team | EXPERIMENTAL | Command layer only (C-34); the ledger authorizes by role |
| Human-device attestation for approvals (T2) | UNIMPLEMENTED | Approvals are signed by the approver's device |
| Collaborative rich-text descriptions (Automerge), inventory deltas | UNIMPLEMENTED | FieldOps R10 |
| Accessibility audit (axe) | UNIMPLEMENTED | Task FO-10. Keyboard use and labels were built in but not audited |

## TwinForge (ADR 0024)

Evidence: `docs/test-reports/2026-11-15-twinforge-tests.txt` (vitest: scenarios on the demo warehouse, rule/graph/replication properties, MQTT through an in-process aedes broker over TCP and WebSocket). **No physical equipment is connected; every reading is SIMULATED.**

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Entity schema (kinds, metrics, positions in mm, streams, dependencies, link to FieldOps assets), signed definition events, per-property conflict history, retirement warnings with hidden dangling edges | REAL | `commands.test.ts`, `replication.test.ts` (convergence property, 25 runs) |
| Deterministic telemetry simulator with five scenarios (normal, abnormal temperature, degradation, disconnection, recoverable failure) | SIMULATED (tested) | `scenarios.test.ts` (30 simulated minutes of normal operation raise no alerts; each fault produces its expected detections), `telemetry.test.ts` (bit-identical regeneration) |
| Threshold rules with hysteresis and hold time, EWMA spike detector, CUSUM drift detector, staleness | REAL (on simulated data) | `rules.test.ts` (no-flap property; CUSUM outage regression found during development) |
| Alerts as ledger events with cross-node deduplication; root-cause trigger proposals with a human approval gate | REAL | `replication.test.ts` (two nodes, same keys, one trigger) |
| Impact analysis with explanation paths and backups, single points of failure | REAL | `graph.test.ts` (500-run property against a reference fixpoint) |
| History reconstruction from the ledger at any twin time | REAL | `replication.test.ts` (alert open/closed and positions at 8 instants) |
| MQTT transport for simulated readings (MQTT.js client, aedes dev broker, TCP and WebSocket), reconnect after broker restart | EXPERIMENTAL | `mqtt.test.ts`. Found and worked around an aedes 1.2.0 + `ws` stream issue (C-37). Not tested against the Compose Mosquitto service (Docker unavailable) |
| Telemetry store on IndexedDB (Dexie) | REAL (fake-indexeddb) | `telemetry.test.ts` contract on memory and Dexie |
| Original GLB asset kit, reproducible optimization pipeline, license register | REAL | `pnpm --filter @ghostrelay/twin-assets check:assets` (26 models, 5,548 triangles, 123,436 bytes from 403,976); `docs/assets/licenses.md` |
| 3D view (R3F instancing, canvas-click selection, status beacons, STALE/SIMULATED badges, heatmap, dependency lines), 2D plan fallback and alternative, inspector with live readings and charts, timeline (historical reconstruction, read-only), editor (2D drag, relationships), approval → keyed outbox → FieldOps work order, offline operation and persistence across reload | REAL (on simulated data) | `docs/test-reports/2026-11-18-twinforge-e2e.txt` (Playwright, 3/3: journey, WebGL-unavailable fallback, performance probe). Defects found by these runs and fixed: GLB dequantization transform dropped (every model drawn as a unit box), React DOM `removeChild` error on 3D→2D, interrupted demo seed left a half-built twin, stale server served old chunks. 3D gizmo drag is not exercised by a test (2D drag is) |
| Rendering performance | Measured, software GL only | `docs/test-reports/2026-11-19-twinforge-perf.json`: 563 instances, 63,674 triangles, 113–116 draw calls; 12.9–15.6 fps (p50 63–76 ms/frame) on SwiftShader (CPU rasterizer, Xeon W-2133). No GPU measurement; see `docs/blockers.md` |
| Real device adapters | UNIMPLEMENTED | Ingest rejects `simulated: false` readings until a verified adapter exists |

## FlowEngine (ADR 0025)

Evidence: `docs/test-reports/2026-11-18-flowengine-tests.txt` (vitest: unit, integration with a local HTTP test server, fast-check properties, schedule triggers; earlier run `2026-11-15-flowengine-tests.txt`) and `docs/test-reports/2026-11-18-local-first-e2e.txt` (Playwright).

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Graph schema v1, validator (cycles, reachability, ports, references, approval dominance, allowlist, budgets), IR with hash | REAL | `compile.test.ts` (cycle detection vs reference closure, 1000 runs) |
| Expression language with step budget, no code execution | REAL | `compile.test.ts` (termination fuzz, 2000 runs; found a TypeError on non-string paths, fixed) |
| Event-sourced instances, owner/epoch fencing, terminal absorption, deterministic fold | REAL | `determinism.test.ts` (30 delivery orders + rebuild), `runtime.test.ts` (takeover, duplicate-risk flag) |
| Approval gate bound to exact inputs, deny-overrides | REAL | `determinism.test.ts` (40-run property), `runtime.test.ts` |
| Retries with backoff, dead-letter queue with retry/skip/abort, ambiguous non-idempotent effects never auto-retried | REAL | `runtime.test.ts` |
| Crash consistency: write-ahead `step.started`, restart, one local record per step key | REAL | `runtime.test.ts` (25 crash points) |
| Offline-capable steps continue, cloud steps durably queued and resumed | REAL | `runtime.test.ts` (anomaly workflow end to end) |
| Triggers: manual, ledger event, telemetry threshold, schedule (only while a runtime is active) | REAL | Threshold end to end in the browser from a SIMULATED TwinForge alert (`flows.spec.ts`); schedule: `schedule.test.ts` (once per slot, publisher only, no backfill; 30-run property) |
| HTTP connector (allowlist, Idempotency-Key, size cap, sanitized output) | EXPERIMENTAL | Tested against a local server only |
| AI connector (OpenAI-compatible) | EXPERIMENTAL | Tested against a local stand-in server; no model was evaluated |
| Test runs, templates incl. equipment anomaly | REAL | `runtime.test.ts` |
| React Flow editor (templates, live validation, handle-drag connect, publish, version history), execution visualization, step inspector with signed step history, approval panel, test runs, connectivity panel | REAL | `docs/test-reports/2026-11-18-local-first-e2e.txt` (Playwright `flows.spec.ts`, 2/2). The AI endpoint in that run is a TEST DOUBLE (Playwright route); no model was called. Dead-letter panel exercised by engine tests only |
| AI endpoint API key storage | EXPERIMENTAL (known risk) | Stored in this browser's `localStorage`, never in graphs or the ledger. Any script running on the origin can read it; prefer an edge endpoint without a key or a hub-side proxy |
| Parallel/join, compensation, Automerge co-editing, T2 attestation | UNIMPLEMENTED | ADR 0025 consequences |

## Ghost Kernel browser runtime (ADR 0021)

Evidence: `docs/test-reports/2026-11-14-kernel-tests.txt` (vitest raw output) and `docs/test-reports/2026-11-14-kernel-bench.md`. IndexedDB behavior was tested in Node through fake-indexeddb. Real IndexedDB was exercised only by the Chromium benchmark (headless Chromium 159 via Playwright), not by the test suite.

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Versioned signed envelope, canonical serialization, id/digest/signature verification | REAL | `envelope.test.ts` (RFC 8785 key-order vector, tamper property) |
| Strict-header and payload schema validation, event migrations (upcasters) | REAL | `kernel.test.ts` (task.created v1→v2, invalid payloads quarantined, unknown future types stored) |
| Append-only persistence on IndexedDB via Dexie, atomic batches, explicit store ownership | REAL | `persistence.test.ts` (contract run on memory and Dexie/fake-indexeddb). Real IndexedDB: Chromium benchmark |
| Idempotent ingestion, out-of-order buffering, Lamport check, equivocation detection | REAL | `kernel.test.ts`, `properties.test.ts` |
| Causal authorization from ledger authority, deny-overrides on revocation during partitions | REAL | `kernel.test.ts`, `properties.test.ts` (revocation property) |
| Projections, snapshots, rewinds, deterministic replay, read-model repair | REAL | `properties.test.ts` (rebuild, snapshot-seeded reopen), `persistence.test.ts` |
| Aggregates: workspace, assets, tasks, inspections, incidents with no-LWW conflict policy | REAL | `kernel.test.ts`, `properties.test.ts` (safety invariants) |
| Optimistic local updates, interrupted-write recovery (reservations) | REAL | `persistence.test.ts` (crash between reservation and commit, key unavailable, commit failure rollback) |
| Automerge collaborative text behind signed envelopes | REAL | `docs.test.ts` (3-editor convergence property, tamper and authority gates) |
| WebCrypto Ed25519 fast verifier | EXPERIMENTAL | Opt-in. Engine agreement on crafted edge cases is not guaranteed (design review C-24) |
| Sync transport, hub bridge, Command Center integration, payload shredding, suspicion review | UNIMPLEMENTED | Spec tasks KB-12..KB-15 |

## Identity, tenancy and device trust (ADR 0020)

Evidence: `docs/test-reports/2026-11-14-identity-pytest.txt`, `2026-11-14-identity-e2e.txt`, `2026-11-14-trust-vitest.txt`. PostgreSQL behavior was tested on PGlite (PostgreSQL 17.5 in WebAssembly). It was not tested on the PostgreSQL 18 Compose image, because Docker is unavailable on the dev machine (`docs/blockers.md`).

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Password signup and login (Argon2id, lockout, timing-equal failures) | REAL | `tests/identity/test_auth.py`, e2e |
| Cookie sessions (HttpOnly, idle/absolute expiry, CSRF, list and revoke) | REAL | `test_auth.py`, e2e |
| OIDC login (code + PKCE, nonce, JWKS) | EXPERIMENTAL | `test_oidc.py` against a fake provider only. No real IdP tested |
| Email verification, password reset, invitation email delivery | UNIMPLEMENTED | Invitations use a manual single-use link |
| Workspaces, onboarding checklist, sites and zones | REAL | `test_members.py`, e2e |
| Memberships, invitations, role bindings (system roles, resource scope) | REAL | `test_members.py`, e2e |
| Custom roles | UNIMPLEMENTED | Only the six system roles exist |
| Device enrollment (Ed25519 proof of possession, SAS), approval, suspend, revoke | REAL | `test_devices.py`, e2e |
| Browser key custody (WebCrypto non-extractable key in IndexedDB) | REAL | e2e (Chromium). The software fallback is labeled `software` and was not exercised in e2e |
| OS keystore / hardware key custody (native agents) | UNIMPLEMENTED | Accepted as `key_storage` values only |
| Device-signed requests (timestamp window, nonce replay protection) | REAL | `test_devices.py` |
| Offline grants and signed revocation lists, offline verification (Python + TS) | REAL | `test_grants.py`, `packages/trust` vectors and property tests, e2e |
| Tenant isolation: PostgreSQL RLS (FORCE) + composite FKs | REAL | `test_tenancy.py`, e2e cross-tenant test |
| Tenant isolation: object storage keys | REAL | `tests/test_tenant_boundaries.py` (moto S3) |
| Tenant isolation: NATS subjects and permissions | EXPERIMENTAL | Subject helpers unit-tested. Not exercised against a NATS server |
| Signed, hash-chained audit history with verification | REAL | `test_audit.py`, e2e |
| Bridge from hub audit events to the TrustVault ledger | UNIMPLEMENTED | Design review C-19 |

## TrustVault (ADR 0026)

Evidence: `docs/test-reports/2026-11-18-trustvault-tests.txt` (40 tests, property runs 1000), `2026-11-18-trustvault-verify-e2e.txt` (Playwright 3/3), `2026-11-18-trustvault-cli-smoke.txt`, `2026-11-18-trustvault-security-scans.txt`.

| Capability | Status | Evidence / limits |
| --- | --- | --- |
| Signed event verification (envelope, id hash, payload digest, Ed25519 strict, workspace) re-run from raw records | REAL | `audit.test.ts` (1000-run mutation property), kernel suite |
| Tamper-evident audit history: chain gap, broken link and fork detection | REAL | `audit.test.ts` |
| Signed audit checkpoints (RFC 6962 Merkle root over a causal cut), inclusion proofs, rollback and rewrite detection | REAL | CT reference vectors, 1000-run inclusion property. Checkpoints are created on demand; nothing schedules or exchanges them between peers yet (EXPERIMENTAL as a protocol) |
| Content-addressed evidence store (memory, file backends), verified reads, store audit | REAL | `operations.test.ts`. Browser evidence files still use the FieldOps/RelayNet store; this store is not wired into the web app |
| Evidence manifests and packages (trust chain, witness paths for removed authors, custody records, checkpoint proofs) | REAL | `verify.test.ts`, e2e |
| Independent evidence verifier: valid, invalid, unknown-trust, revoked-device per event, file, manifest and checkpoint | REAL | library, CLI (`pnpm --filter @ghostrelay/trustvault build && … cli verify`) and `/verify` page, which runs offline in the browser. Does not re-check role permissions (L-TV-5) |
| Encrypted portable bundles (XChaCha20-Poly1305, scrypt passphrase or X25519 recipient) | REAL | `bundle.test.ts` (bit-flip property, header binding, cost bounds, size limits). The `/verify` page opens passphrase bundles only; recipient-key bundles open in the library and CLI |
| Device trust inspection (status, roles, fingerprints, rotation links, equivocation, activity counts) | REAL | `keys.test.ts`, `operations.test.ts`. Library only; no Command Center screen yet |
| Key rotation with proof of possession of both keys; lost/compromised device replacement | REAL | `keys.test.ts`. Anchor keys cannot be rotated (L-TV-7). No UI yet |
| Device revocation reconciliation (concurrent events of removed devices, affected aggregates) | REAL | `operations.test.ts`, partition scenario on two kernels |
| Chain-of-custody records and break detection | REAL | `operations.test.ts`. Records what people signed, not physical handling (L-TV-12) |
| Security alerts (revoked-device activity, equivocation, quarantine, evidence mismatch/missing, custody break, checkpoint rollback), deterministic ids, acknowledgement | REAL | `operations.test.ts` including two independent nodes converging on one alert. Detection runs when called; nothing schedules scans and there is no alert UI yet. Alerts never act automatically |
| Encrypted keyfiles, passphrase change, log redaction | REAL | `keys.test.ts`. Software keys, not hardware-backed (L-TV-3, L-TV-4) |
| Hardware-backed key custody (TPM, Secure Enclave, HSM, security keys) | UNIMPLEMENTED | `docs/blockers.md` |
| Human-device attestation (`attest`) for T2+ approvals | UNIMPLEMENTED | ADR 0017, design review C-05 |
| Crypto-shredding (ADR 0018) | UNIMPLEMENTED | Spec TV-14 |

## TimeMachine (ADR 0029)

Evidence: `docs/test-reports/2026-11-19-timemachine-tests.txt` (vitest 41/41 tests in core package; properties: P-TM-1 through P-TM-8 at 100+ runs each), `2026-11-19-timemachine-e2e.txt` (Playwright web composition). **GhostMind integration uses a scripted test-double model; no real LLM was run.**

| Capability | Status | Evidence / limits |
| --- | --- | --- |
| Ledger-based time axes and coordinates: Lamport, HLC, wall-clock reference, causal cuts with witnessed frontiers | REAL | `times.test.ts` (HLC round-trip, `T_ref` clock-jump recovery), `cuts.test.ts` (frontier witness property) |
| Cut reconstruction: read models recomputed from the ledger at any cut (past, concurrent, future) | REAL | `replay.test.ts` (reconciliation property), core tests |
| Causal graphs: deterministic linearization, happened-before partial order, event paths | REAL | `causal.test.ts` (path property, cycle detection) |
| Snapshots: indexed by cut, persisted, seeded replay from any snapshot | REAL | `snapshots.test.ts` (rebuild from snapshot-seeded state), property tests |
| Checkpoints: compact ledger ranges, idempotent replay to a checkpoint cut, authority-filtered ledgers | REAL | `checkpoints.test.ts` (determinism, authority filter property) |
| Playback: deterministic event-by-event replay with projectors, read-model consistency | REAL | P-TM-1 (100 runs: rebuild determinism) |
| Scenario forks: branches from a cut with independent replay and no effect on the canonical ledger | REAL | `scenarios.test.ts` (isolated state, deterministic rewind), P-TM-2 (100 runs) |
| Scenario edits: synthetic events on a scenario, convergence on a hypothetical causal past | REAL | `scenarios.test.ts` (two replicas converge), P-TM-3 (100 runs), P-TM-4 (100 runs: invariant under insertion and removal) |
| Investigation workspaces: pinned events, notes, findings from GhostMind or rule digest, export and import with digest verification | REAL | `records.test.ts` (digest coverage, immutability), P-TM-5 (100 runs) |
| Session records: structured log of an investigation, signed events, verifiable chain | REAL | `records.test.ts`, P-TM-6 (100 runs: properties) |
| Authority-based cut filtering: view a cut from a suspect device's authorized scope | REAL | `causal.test.ts`, P-TM-7 (100 runs: filter determinism) |
| Diff computation: event-level delta between two cuts (added, removed, changed), scoped to an asset or device | REAL | `diff.test.ts`, P-TM-8 (100 runs: consistency with replay) |
| GhostMind integration: ask about a cut, get model recommendations and rule-based findings, save to workspace | REAL (test-double model) | `investigation.test.ts`, e2e (test double). No real LLM evaluated (L-TM-1) |
| Web composition: root, app hooks, all components (timeline, event-detail, causal, state-panel, snapshots, compare, scenarios, investigation) | REAL | `2026-11-19-timemachine-e2e.txt` |
| Browser storage, persistence across page reload, local export | REAL | Dexie store with cutblocks, snapshots, workspaces |
| Audit trail of pinned events and findings | REAL | Session records carry a chain of command with signatures |
| Offline investigation with no network | REAL | All computation is local; only export/import cross nodes |
| Deterministic model outputs (for offline reproducibility and auditability) | REAL | Test setup; model behavior was deterministic in test doubles (L-TM-2) |
| Real model evaluation | UNIMPLEMENTED | Needs model hardware and offline-safe providers. L-TM-1 |
| Automerge note editing (collaborative notes) | UNIMPLEMENTED | TM-08 |
| Multi-cut comparison view | UNIMPLEMENTED | TM-09 |
| Incident root-cause decision tree builder | UNIMPLEMENTED | TM-10 |

## GhostMind (ADR 0027)

Evidence: `docs/test-reports/2026-11-19-ghostmind-tests.txt` (vitest 33/33; properties at 1000/1000/1000/300/60 runs), `2026-11-19-ghostmind-e2e.txt` (Playwright journey; runs 1 and 2 failed and are kept), `2026-11-19-local-first-e2e.txt` (10/10 with the other local-first journeys), `2026-11-19-kernel-tests-agent-role.txt`, `2026-11-19-ghostmind-security-scans.txt`. **Every model in these tests is a scripted test double. No real LLM was run.**

| Capability | Status | Evidence / limits |
| --- | --- | --- |
| LangGraph.js orchestration: fixed acyclic graph, typed state, recursion limit, durable checkpoints (IndexedDB in browsers), resume after interruption | REAL | `failures.test.ts` (abort mid-run, new process resumes, no repeated agents or duplicate records), e2e |
| Human approval gate (breakpoint before `approval`, decisions from the ledger, deny-overrides, params-hash binding, optional distinct approver) | REAL | `workflow.test.ts`, e2e (approve, reject). Defect found and fixed: `interrupt()` fails in browsers (C-49) |
| Deterministic authorization: exclusive `agent` role, agent cannot approve, execute, change policy, request runs or admit devices | REAL | `agent-role.test.ts`, `failures.test.ts` |
| Tool permissions per agent, strict arguments, read-only tools | REAL | `failures.test.ts`, 300-run permission property |
| Structured outputs: observation, hypothesis (confidence), recommendation, uncertainty; references grounded in retrieved records; rejections recorded | REAL | 1000-run grounding property, hallucination test, e2e (invented reference rejected). Prose is not fact-checked (L-GM-1) |
| Budgets: steps, model calls, tokens, tool calls, wall time | REAL | per-limit tests and a 60-run property |
| Provider fallback across local, edge and cloud; error classification; size caps; timeouts | REAL against HTTP doubles | `providers.test.ts`, `failures.test.ts`. Not run against a live Ollama, vLLM or cloud API |
| OpenAI-compatible adapter (Ollama, vLLM, hosted) | EXPERIMENTAL | Request format from the official docs; tested with fakes only |
| Anthropic adapter | EXPERIMENTAL | Request format from the official docs (2026-11-18); tested with a fake only; browser CORS not verified |
| Cloud providers gated by the signed workspace policy | REAL | `failures.test.ts` (blocked, then allowed after `mind.policy.set`) |
| Prompt-injection handling (tagged data blocks, neutralized delimiters, flags, taint, Guardian) | REAL | injection test with an obedient model; 1000-run delimiter property. Heuristics are English patterns (L-GM-3) |
| Sentinel, Archivist, Forecaster, Guardian (deterministic agents, work with no model) | REAL | degraded-mode tests and e2e. Forecaster score is a heuristic (L-GM-9) |
| Investigator, Strategist, Coordinator (model-assisted) | EXPERIMENTAL | Behavior verified only with scripted models; quality depends on the model (L-GM-2) |
| Degraded mode (no model): rule-based plan and proposals, labeled | REAL | `failures.test.ts`, e2e |
| Monitoring UI: execution graph, steps, latency, tokens, provider attempts, tool calls, findings with source records, rejections, risk, plan, proposals, approvals, outcomes | REAL | e2e (Chromium only) |
| Equipment incident investigation and recovery-plan workflow (twin fault → investigation → plan → approved FieldOps work order) | REAL (SIMULATED telemetry, test-double model) | e2e |
| Evaluation set with recorded real-model outputs | UNIMPLEMENTED | Needs model hardware (`docs/blockers.md`) |
| MCP server for GhostMind tools | UNIMPLEMENTED | Spec GM-13 |
| Node (non-browser) GhostMind host with keys from the environment | UNIMPLEMENTED | L-GM-7, L-GM-8 |

## Knowledge Hub (ADR 0028)
Evidence (raw output under `docs/test-reports/`): `2026-11-19-api-pytest-full-final.txt` (full hub suite), `2026-11-19-knowledge-tests-kh.txt` (offline client, 24), `2026-11-19-mind-tests-kh.txt` (37), `2026-11-19-flowengine-tests-kh.txt` (31), `2026-11-19-knowledge-e2e-run3.txt` (browser journey; run 1 and run 2 failed on test selectors and are kept), `2026-11-19-knowledge-eval-run1.txt` to `run4.txt` (run 1 shows the defect fixed as C-55), `2026-11-19-fieldops-e2e-after-kh.txt`, `2026-11-19-mind-flows-e2e-after-kh.txt`. **The database in every test is PostgreSQL 17.5 (PGlite) with pgvector, not PostgreSQL 18 in Docker. No real embedding model and no real language model was run.**

| Capability | Status | Evidence / limits |
| --- | --- | --- |
| Document upload and versioning (bytes, SHA-256, history, no-op on identical content, source references) | REAL | `test_api.py`, e2e |
| Text extraction: text, Markdown (front matter), HTML, CSV, JSON | REAL | `test_units.py` |
| Text extraction: PDF (pypdf, text PDFs) and DOCX | REAL for the tested files | Generated one-page PDF and generated DOCX, not real-world files. Scanned and encrypted PDFs rejected with a typed error. No OCR (L-KH-1) |
| Metadata processing (title, type, collection, classification, site or zone, tags, source reference) | REAL | `test_api.py`, `test_units.py` |
| Deterministic structure-aware chunking with stable ids | REAL | Hypothesis properties: exact slices, coverage, size bound, determinism, unique ids (`test_chunking.py`) |
| Embedding provider `hashing-v1` (default) | REAL, not semantic | Offline, deterministic, identical in TypeScript (fixture parity). Matches words and word parts, not meaning (L-KH-2) |
| Embedding provider OpenAI-compatible (Ollama, vLLM, hosted) | EXPERIMENTAL | HTTP double only; cloud locality refused without `GR_KB_ALLOW_OFF_NODE` |
| PostgreSQL full-text keyword index | REAL | `test_api.py`, evaluation |
| pgvector index and vector search | EXPERIMENTAL | PostgreSQL 17.5 (PGlite) with pgvector; HNSW index created but not exercised by tiny corpora; no PostgreSQL 18 or scale test |
| Hybrid retrieval (RRF), modes, degradation reporting | REAL | Embedding outage falls back to keyword and says why. Measured: plain fusion is not better than keyword alone on this dataset; reranking restores it |
| Reranking | REAL (heuristic) | `heuristic-v1`, deterministic, not a learned cross-encoder (L-KH-2) |
| Metadata and permission filtering | REAL | Role x site x restricted x tenant matrix in every mode, listings, versions, citations; evaluation: 0 leaks |
| Source-grounded answers, extractive | REAL | Verbatim sentences of one cited document, evidence gate; 9 of 9 unanswerable questions abstained (eval runs 2 to 4) |
| Source-grounded answers, generative | EXPERIMENTAL | Per-sentence verification tested with a scripted chat double only |
| Citations (document, version, heading, range, quote) | REAL | 32 of 32 quotes are exact substrings of the stored text at the cited range |
| Incremental indexing | REAL | Unchanged chunks keep embeddings; a new version serves only after it is indexed |
| Asynchronous processing, status, leases, backoff, retry, worker CLI | REAL | Permanent and transient failures, lease reclaim, embedding outage. The `kb-worker` loop is not run as a separate process in tests |
| Deletion when a source record is removed | REAL | Text, bytes, chunks and embeddings purged; audit trail and tombstone remain |
| Offline collections: signed export, key pinning, expiry, at-rest re-verification, offline search and answers | REAL | `knowledge.test.ts` (Python-signed fixture verified in TypeScript, tamper property), e2e with the network off. Not revocable remotely (L-KH-6) |
| GhostMind `query_knowledge` tool, `knowledge` source kind, Archivist lookup | REAL (scripted model) | `packages/mind/src/knowledge.test.ts` |
| FlowEngine `knowledge` node, template, port selection, `pure` effect retry | REAL | `packages/flowengine/src/knowledge.test.ts`; hub lookups need an approval |
| Browser wiring of lookups into GhostMind and FlowEngine | EXPERIMENTAL | Compiles; existing journeys pass; no browser journey runs a lookup |
| FieldOps "Related knowledge" panel and incident indexing | EXPERIMENTAL | Compiles; FieldOps journey passes; the panel has no browser test |
| Management UI and workspace assistant | REAL | e2e journey (Chromium), 390 px width check |
| Evaluation dataset (13 synthetic documents, 47 questions) and script | REAL | `datasets/knowledge-eval/`, `services/api/scripts/kb_eval.py`; small and lexically friendly |
| Automerge articles, `kb.source.added` and `kb.article.published` ledger events | UNIMPLEMENTED | KH-08, C-52 |
| OCR, scanned PDFs, legacy DOC | UNIMPLEMENTED | |
| Semantic embeddings and cross-encoder reranking measured on real models | UNIMPLEMENTED | KH-16, needs model hardware |

## Command Center (Premium SaaS reference implementation)

Evidence: `apps/web/DESIGN_SYSTEM.md`, Next.js 16 build passes, TypeScript strict typecheck passes.

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Premium visual system (charcoal + violet, operational status colors, typography scale, spacing, motion) | REAL | 24 CSS custom properties in `globals.css`, tested on Chromium (dev server). Exported in `DESIGN_SYSTEM.md` for FieldOps, Twin Studio, Automation Studio, Knowledge Hub |
| WCAG 2.1 AA compliance (typography contrast, focus visible outlines, semantic HTML) | REAL (built-in, not audited) | Focus outline (2px violet, 2px offset), input labels, button text, `role="alert"` on errors. Full validation requires manual assistive-tech testing |
| Reduced-motion support | REAL | Media query respects `prefers-reduced-motion: reduce` across all animations |
| High-contrast mode (Windows HCM) | REAL (fallback colors declared) | Media query with Windows HCM color system, untested on real clients |
| Responsive layouts (mobile 320px to wide 2560px) | REAL | Tested on 320px phone viewport. Sidebar hidden on mobile, visible on tablet+ |
| Component library (Button, Field, Textarea, Select, Card, Badge, Notice, ErrorText, Spinner, StatusDot) | REAL | 12 components with size/variant/tone system, focus states, transitions |
| CommandCenterLayout shell (sidebar nav, search, main content, optional right panel) | REAL | Responsive sidebar. One shared nav list (`COMMAND_CENTER_NAV`) whose links all resolve (checked 2026-12-02: every link returns 200 on the dev server). The search box filters the current sample list only. Callers must pass `simulated`, which renders a visible SIMULATED banner |
| Home page `/` (live system status, module links) | REAL | Restored 2026-12-02 after `be950bb` replaced it with the sample Workspaces screen. `e2e/health.spec.ts` "command center page renders live status" passes again (`docs/test-reports/2026-12-02-e2e-after-nav-fix.txt`) |
| Workspaces sample screen (grid, sync status, detail panel) | SIMULATED | Hardcoded sample workspaces; buttons do nothing. Not linked from navigation. The working workspace list is `/workspaces` |
| Nodes screen `/nodes` (metrics table, status summary) | SIMULATED | Hardcoded sample nodes, SIMULATED banner. No node telemetry is collected |
| Incidents screen `/incidents` (severity, resolution actions) | SIMULATED | Hardcoded sample incidents, SIMULATED banner; actions do nothing. Real incidents live in FieldOps (`/field`) |
| Approvals screen `/approvals` (M-of-N tracking) | SIMULATED | Hardcoded sample approvals, SIMULATED banner; actions do nothing. Real approvals live in FieldOps, FlowEngine and GhostMind |
| Ledger event browser (`/events`) | UNIMPLEMENTED | Removed from navigation 2026-12-02 (it linked to a missing page). Event history is shown per workspace in `/w/<slug>/audit` and per module |
| Keyboard navigation and accessibility | REAL | Tab, Shift+Tab, Enter/Space, Esc all built-in via semantic HTML |
| Build and typecheck | REAL | Next.js 16 build succeeds, TypeScript strict pass |
| Design system documentation and export | REAL | `DESIGN_SYSTEM.md`, Tailwind config exports for other packages |
| Integration with Kernel, RelayNet | UNIMPLEMENTED | Not yet wired; screens use sample data |
| Integration with TrustVault, FieldOps, TwinForge, FlowEngine, Knowledge Hub, GhostMind, TimeMachine | UNIMPLEMENTED | Reference implementation complete; inter-module integration stubbed |
| Accessibility audit (axe, screen readers) | UNIMPLEMENTED | Requires manual testing |
| Lighthouse scoring (target >85 Performance, >90 Accessibility) | UNIMPLEMENTED | Pending audit |

## Product modules

| Module | Status | Evidence | Notes |
| --- | --- | --- | --- |
| Ghost Kernel | EXPERIMENTAL | `docs/test-reports/2026-11-14-kernel-tests.txt`, `2026-11-14-kernel-bench.md` | Browser runtime (`packages/kernel`, ADR 0021) is REAL per the rows below. Not yet wired into the Command Center. No sync transport. The Node/SQLite full node is UNIMPLEMENTED |
| RelayNet | EXPERIMENTAL | `docs/test-reports/2026-11-14-relaynet-tests.txt`, `2026-11-14-relaynet-e2e.txt` | Ledger sync over WebSocket, WebRTC, QR and bundles is REAL per the rows below. Deferred file sync is REAL (RN-08). Document (Automerge) sync and light-node payload scope are UNIMPLEMENTED |
| GhostMind | EXPERIMENTAL (orchestration, authorization and approval REAL; no real model evaluated) | `docs/test-reports/2026-11-19-ghostmind-tests.txt`, `2026-11-19-ghostmind-e2e.txt` | `packages/mind` + `/mind` (ADR 0027). Rows in the GhostMind section. All model behavior in tests comes from scripted test doubles |
| TwinForge | REAL (simulated telemetry) | `docs/test-reports/2026-11-15-twinforge-tests.txt`, `2026-11-18-twinforge-e2e.txt`, `2026-11-19-twinforge-perf.json` | Domain package and web 3D/2D UI verified (vitest 44 tests, Playwright 3/3). All telemetry SIMULATED; no real device adapter. Performance measured on software GL only |
| FlowEngine | REAL (HTTP/AI connectors EXPERIMENTAL) | `docs/test-reports/2026-11-18-flowengine-tests.txt`, `2026-11-18-local-first-e2e.txt` | Engine and React Flow editor verified. HTTP and AI connectors tested only against local servers and a test double. Fork/join, compensation, co-editing, T2 attestation UNIMPLEMENTED |
| TrustVault | REAL (rows in the TrustVault section; attestation, hardware custody and shredding UNIMPLEMENTED) | `docs/test-reports/2026-11-18-trustvault-tests.txt`, `2026-11-18-trustvault-verify-e2e.txt` | `packages/trustvault` (ADR 0026): event re-verification, chain audit, Merkle checkpoints, content-addressed store, manifests, offline verifier (library, CLI, `/verify`), encrypted bundles, custody, key rotation, revocation reconciliation, alerts. Envelope signing and causal authorization live in the kernel (C-30). Device inspection, rotation and alerts have no Command Center screens yet |
| TimeMachine | REAL | `docs/test-reports/2026-11-19-timemachine-tests.txt`, `2026-11-19-timemachine-e2e.txt` | Historical reconstruction, snapshots, playback, scenarios, investigation workspaces with pinned events and findings (ADR 0029). Rows in the TimeMachine section. GhostMind integration is REAL with test-double model; no real LLM evaluated |
| Blackout Labs | EXPERIMENTAL (lab REAL on a SIMULATED network) | `docs/test-reports/2026-12-03-blackout-lab-tests.txt` (65 tests), `2026-12-03-lab-e2e.txt` | `/lab` runs Site Partition and Heal, Flapping Link and Duplicate/Reorder Storm on three fresh in-memory Ghost Kernels (own Ed25519 keys, signed ledgers) synced by real RelayNet sessions; frames pass through `faultyLink` (ADR 0030). The watchdog removes faults; restoration is verified by a convergence probe; abort works; reports come from measured state. UNIMPLEMENTED: clock, inference and sensor faults, signed ledger events for runs, the T3 approval path for non-lab nodes, the multi-process rig and netem |
| Command Center | EXPERIMENTAL (shell, home page and Blackout Labs screen REAL; Nodes, Incidents, Approvals screens SIMULATED sample data) | `docs/test-reports/2026-12-03-acceptance-ui-audit-after-fix.txt` (axe-core: no serious or critical violations on 14 routes at 1440 px and 390 px), `2026-12-02T23-16-24-verify.md` (E2E 17/17) | Nonce CSP on every page (ADR 0031). The filter box only appears on screens that filter |
| Knowledge Hub | REAL (section above) | `docs/test-reports/2026-11-19-knowledge-eval-run4.txt`, `2026-11-19-knowledge-e2e-run3.txt` | Upload, versions, hybrid retrieval, grounded answers, signed offline collections (ADR 0028). Embedding semantics not measured |
| FieldOps | REAL (rows below) | `docs/test-reports/2026-11-14-fieldops-tests.txt`, `2026-11-14-fieldops-e2e.txt` | Daily operations on the local ledger, offline after admission (ADR 0023). Limits in the FieldOps section |
| Edge Runtime | UNIMPLEMENTED | - | |
| Ghost SDK | UNIMPLEMENTED | - | |

## Platform foundation (this phase)

Status is per `docs/development/verification-report.md`. A row is `REAL` only when the linked report shows it passing on this machine.

| Capability | Status | Evidence |
| --- | --- | --- |
| Monorepo (pnpm workspaces, Turborepo) | see report | verification report |
| Lint, format, typecheck (TS strict, mypy strict) | see report | verification report |
| Unit + property tests (Vitest, fast-check, pytest) | see report | verification report |
| Config validation and environment profiles (API, web) | see report | unit tests in `services/api/tests/test_config.py`, `apps/web/src/lib/env.test.ts` |
| Structured logging with redaction | see report | `services/api/tests/test_logs.py` |
| Health and readiness endpoints | see report | `services/api/tests/test_app.py`, e2e |
| API contracts (OpenAPI to TS) | see report | `packages/contracts` tests, `pnpm contracts:check` |
| Database migrations (Alembic, pgvector) | REAL | `docs/test-reports/2026-12-03-infra-integration-after-fix.txt` (upgrade/downgrade/upgrade in a scratch database on PostgreSQL 18 + pgvector 0.8.7) |
| Compose services and profiles | REAL (on this machine) | `docs/test-reports/2026-12-03-infra-integration.txt`, `2026-12-03-infra-integration-after-fix.txt` (postgres, redis, nats, mqtt, s3 up; init; readiness probes 4/4) |
| Observability stack (OTel, Jaeger, Prometheus, Grafana) | EXPERIMENTAL | Configured. Telemetry export from the API is off by default |
| CI workflow | REAL | `.github/workflows/ci.yml`: all 6 jobs (TypeScript, Python on PostgreSQL 18, E2E on PostgreSQL 18, integration with Compose, gitleaks, Kiroween compliance) passed on commit 848ed8b, https://github.com/Faizanmal/GhostRelay/actions/runs/47109552042. The first run failed: `setup-uv@v10` does not exist, and gitleaks flagged two false positives |

## Security controls (2026-12-03)

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Web Content Security Policy with a per-request nonce, `strict-dynamic`, no `unsafe-inline` scripts | REAL | `2026-12-03-csp-nonce-check.txt` (8 pages, all scripts carry the nonce, 0 violations, injected inline handler blocked), `2026-12-03-lab-e2e.txt` (0 violations during a lab run). `style-src` keeps `unsafe-inline`; `connect-src` is open to user-chosen http(s)/ws(s) origins (ADR 0031) |
| Per-client-IP limits on failed logins and signups (429 + Retry-After) | REAL (single process) | `2026-12-03-ratelimit-tests.txt`. In-memory: per process, reset on restart; behind the web proxy all browsers share one key (docs/blockers.md) |
| Tenant isolation, CSRF, hostile upload validation on the hub API | REAL | `2026-12-03-acceptance-api-isolation.txt` (42 checks) |
| Single-VPS deployment (Caddy + Docker Compose + PostgreSQL 18) | REAL (one instance) | Deployed 2026-12-04 at https://ghostrelay.faizanmalik.me on a Google Cloud VM. Verified from outside with a real Let's Encrypt certificate (TLS 1.3, HTTP redirects to HTTPS): smoke test 16/16 PASS, browser check PASS (Blackout Labs report PASS, no CSP violations), axe-core clean on 14 routes at desktop and phone sizes (`docs/test-reports/2026-12-04-live-*.txt`). Before deploying, builds from a clean clone, migrations, sign-up and Knowledge flow, backup/restore and restart persistence were tested on a Docker host (`2026-12-03-deploy-*`, ADR 0032). Single instance, no high availability; the first nightly backup and a restore on the live host are not yet verified. Operator steps: `docs/deployment/vps.md` |
