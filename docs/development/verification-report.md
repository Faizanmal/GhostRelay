# Verification Report

## GhostMind (ADR 0027), 2026-11-19

Same machine (Xeon W-2133, Windows, Node 26.13.1, pnpm 11.18.0, Playwright Chromium). **All models are scripted test doubles; no real LLM was run.** Raw output:

- [`2026-11-19-ghostmind-tests.txt`](../test-reports/2026-11-19-ghostmind-tests.txt): vitest 33/33 (workflow, failure modes, providers, properties).
- [`2026-11-19-kernel-tests-agent-role.txt`](../test-reports/2026-11-19-kernel-tests-agent-role.txt): kernel 42/42 including the exclusive `agent` role.
- [`2026-11-19-ghostmind-e2e.txt`](../test-reports/2026-11-19-ghostmind-e2e.txt): browser journey, passed on run 3. Run 1 found that LangGraph's `interrupt()` does not work in browsers (fixed with a static breakpoint, C-49); run 2 failed on a test selector.
- [`2026-11-19-local-first-e2e.txt`](../test-reports/2026-11-19-local-first-e2e.txt): all local-first journeys 10/10 after the change.
- [`2026-11-19-ghostmind-security-scans.txt`](../test-reports/2026-11-19-ghostmind-security-scans.txt): audit (pre-existing moderate minimatch advisory in lint tooling), licenses, gitleaks clean.

Repository check: [`2026-11-19T06-21-04-verify.md`](../test-reports/2026-11-19T06-21-04-verify.md) (`pnpm verify`): **all steps PASS**. The run before it, [`2026-11-19T06-17-04-verify.md`](../test-reports/2026-11-19T06-17-04-verify.md), failed the format check on four files (three test files and `pnpm-workspace.yaml`, which pnpm edited to add the release-age exclusion); they were formatted and the full check re-run. As before, `uv` was put on PATH for the process (`%USERPROFILE%\.local\bin`).

Evidence lost: re-running the local-first suite overwrote `2026-11-18-twinforge-perf.json`, `2026-11-18-twinforge-perf-view.png` and `2026-11-18-twinforge-3d-overview.png` (fixed file names in the specs). They now hold 2026-11-19 data and were renamed `2026-11-19-*`; the specs write dated names. The 2026-11-18 values quoted below (13–15 fps) have no raw file anymore; the 2026-11-19 re-run measured 12.9–15.6 fps with the same 563 instances and 63,674 triangles.

Gate: `docs/phase-gates/ghostmind-gate.md`. Not verified: any real model (local or cloud), browsers other than Chromium, a Node host.

---

## TrustVault evidence and key lifecycle (ADR 0026), 2026-11-18

Same machine (Xeon W-2133, Windows, Node 26.13.1, pnpm 11.18.0, Playwright Chromium). Raw output:

- [`2026-11-18-trustvault-tests.txt`](../test-reports/2026-11-18-trustvault-tests.txt): vitest 40/40 in 7 files. Properties at 1000 runs (event tamper, package mutation, Merkle inclusion), 100 runs (ciphertext bit flip).
- [`2026-11-18-trustvault-verify-e2e.txt`](../test-reports/2026-11-18-trustvault-verify-e2e.txt): `/verify` journey, 3/3 on run 2. Run 1 failed on a test selector that also matched Next's route announcer; kept in the file.
- [`2026-11-18-trustvault-cli-smoke.txt`](../test-reports/2026-11-18-trustvault-cli-smoke.txt): bundled CLI on real files.
- [`2026-11-18-trustvault-security-scans.txt`](../test-reports/2026-11-18-trustvault-security-scans.txt): `pnpm audit` (1 moderate, dev tooling under `apps/web`, not in TrustVault's tree), gitleaks 8.30.1 (history clean; 2 false positives on a comment fixed by rewording), production licenses (MIT).

Repository check: [`2026-11-18T20-58-07-verify.md`](../test-reports/2026-11-18T20-58-07-verify.md) (`pnpm verify`): **all steps PASS**, including the hub e2e suite (14/14). Its lint, typecheck, unit-test and build steps replayed the Turborepo cache from the run before. That earlier run, [`2026-11-18T20-56-22-verify.md`](../test-reports/2026-11-18T20-56-22-verify.md), executed them for real and they passed, but it failed `contracts:check` and e2e because `uv` (installed in `%USERPROFILE%\.local\bin`) was not on the tool shell's PATH. The passing run prepended that directory for the process only.

Gate and limits: `docs/phase-gates/trustvault-security-gate.md`. Not verified: browsers other than Chromium, hardware-backed keys (none implemented), checkpoint exchange between peers (not implemented), Command Center screens for devices and alerts (not implemented).

---

## TwinForge (ADR 0024) and FlowEngine (ADR 0025) in the browser, 2026-11-18

Machine: Intel Xeon W-2133 (12 threads), 31.7 GB RAM, Windows, Node 26.13.1, pnpm 11.18.0, Playwright Chromium 159 headless (WebGL through SwiftShader, a CPU rasterizer). Raw output:

- [`2026-11-18-local-first-e2e.txt`](../test-reports/2026-11-18-local-first-e2e.txt): Playwright, 5/5 passed on a fresh `next build` (`pnpm --filter @ghostrelay/web e2e:twin`).
- [`2026-11-18-flowengine-tests.txt`](../test-reports/2026-11-18-flowengine-tests.txt): FlowEngine lint, typecheck, vitest 25/25 (adds `schedule.test.ts`).
- [`2026-11-18-twinforge-e2e.txt`](../test-reports/2026-11-18-twinforge-e2e.txt), [`2026-11-19-twinforge-perf.json`](../test-reports/2026-11-19-twinforge-perf.json) and the screenshot [`2026-11-19-twinforge-3d-overview.png`](../test-reports/2026-11-19-twinforge-3d-overview.png) (re-run on 2026-11-19; the 2026-11-18 perf JSON and screenshots were overwritten by that re-run because the specs used fixed file names, and are lost; the 2026-11-18 run measured 13–15 fps), and two earlier failing runs kept as found (`*-before-removechild-fix.txt`, `*-first-journey-run.txt`).

| Requirement | Result | Evidence |
| --- | --- | --- |
| TwinForge: demo warehouse, real canvas click selects equipment, inspector with SIMULATED badge, live readings and chart, heatmap and dependency layers | PASS | `twin.spec.ts` |
| TwinForge: SIMULATED fault → alerts → trigger proposal → human approval → exactly one FieldOps work order, still one after reload | PASS | `twin.spec.ts` |
| TwinForge: historical reconstruction is read-only (editor disabled, banner), returns to live | PASS | `twin.spec.ts` |
| TwinForge: 2D plan selection, 2D drag edit recorded in history, relationship added, switch back to 3D keeps selection; WebGL-unavailable fallback (`?nowebgl`) | PASS | `twin.spec.ts` |
| TwinForge: keeps simulating and recording with no internet path; ledger and telemetry persist across reload | PASS | `twin.spec.ts` (all non-loopback hosts aborted) |
| TwinForge rendering performance | Measured, no target asserted | `twin-perf.spec.ts`: 563 instances, 63,674 triangles, ~113 draw calls, 13–15 fps on SwiftShader. Asserts only structure (instances > 100, triangles > the kit, draw calls < 300) |
| FlowEngine: equipment anomaly template validated, locality shown, TEST run with simulated connectors, published (v1) and enabled | PASS | `flows.spec.ts` |
| FlowEngine: started by a SIMULATED TwinForge alert; inspection task and incident created through FieldOps with the browser offline; approval previews the AI inputs; cloud AI step durably deferred (`cloud-unavailable`), no call while offline; one call with a 64-hex idempotency key on reconnect; run completes; reload repeats no effect | PASS | `flows.spec.ts`. The AI endpoint is a TEST DOUBLE (Playwright route); no model was called |
| FlowEngine editor: live validation (unreachable, allowlist), handle-drag connect, approval dominance refuses an unguarded HTTP node, publish disabled | PASS | `flows.spec.ts` |
| FlowEngine schedule trigger: once per slot, publisher only, no backfill after a stopped period | PASS | `schedule.test.ts` (30-run property) |

Defects found by these runs and fixed: GLB dequantization transform dropped in the 3D scene (every model drawn as a unit box); React DOM `removeChild` error when switching 3D→2D; interrupted demo seeding left a configured but incomplete twin; Playwright reused a stale server after a rebuild (`ChunkLoadError`).

Repository check: [`2026-11-18T18-19-11-verify.md`](../test-reports/2026-11-18T18-19-11-verify.md) (`pnpm verify`, full): **all steps PASS** — format, lint, typecheck, unit tests, build, contracts up to date, compose config, and the hub e2e suite (Playwright 14/14 with the FastAPI server on PGlite: health, identity, FieldOps, RelayNet). The API in that e2e run was started fresh on CPython 3.14.10. Lint/typecheck/unit-test steps were Turborepo cache replays for packages whose inputs did not change, including the Python API's ruff, mypy and pytest.

Earlier runs on this machine, kept as found: [`2026-11-18T17-48-32-verify.md`](../test-reports/2026-11-18T17-48-32-verify.md) (contracts FAIL: `uv` not installed) and [`2026-11-18T18-11-01-verify.md`](../test-reports/2026-11-18T18-11-01-verify.md) (format FAIL: the copied venv had been renamed inside the repo). Fix: uv 0.13.9, CPython 3.14.10, fresh `services/api/.venv`, copied venv moved out of the repo (`docs/blockers.md`).

Not verified: 3D gizmo drag, the FlowEngine dead-letter panel in the browser (engine tests only), a real AI model or HTTP service, GPU rendering, browsers other than Chromium, multi-device sync of twin and workflow events in the browser.

---

## FieldOps (ADR 0023), TrustVault services, RelayNet file sync, 2026-11-14

Same machine. Raw output:
- [`2026-11-15T21-37-22-verify.md`](../test-reports/2026-11-15T21-37-22-verify.md): `pnpm verify` on the uncommitted tree, all steps PASS (14/14 Playwright tests). Turborepo replays cached logs for packages whose inputs did not change.
- [`2026-11-15T21-20-26-verify.md`](../test-reports/2026-11-15T21-20-26-verify.md): the previous run, which FAILED lint (two unused variables in `relaynet/src/blobs.ts`) and one RelayNet test. That test (file transfer through a relay with 5% packet drop) used a plain connection for one link; a dropped handshake frame left that link down for good. It passed standalone and failed under the parallel turbo load. Fixed by giving every link a reconnector. Both fixes are in this change.
- [`2026-11-14-fieldops-tests.txt`](../test-reports/2026-11-14-fieldops-tests.txt) (10 tests), [`2026-11-14-fieldops-e2e.txt`](../test-reports/2026-11-14-fieldops-e2e.txt) (2 journeys), [`2026-11-14-trustvault-tests.txt`](../test-reports/2026-11-14-trustvault-tests.txt) (4), [`2026-11-14-relaynet-tests-rn08.txt`](../test-reports/2026-11-14-relaynet-tests-rn08.txt) (33), [`2026-11-14-kernel-tests-after-fieldops.txt`](../test-reports/2026-11-14-kernel-tests-after-fieldops.txt) (40), [`2026-11-14-relaynet-c29-regression-before-fix.txt`](../test-reports/2026-11-14-relaynet-c29-regression-before-fix.txt) (the C-29 regression test failing on the old codec).

| Requirement | Result | Evidence |
| --- | --- | --- |
| Complete workflow: asset → passport → template → inspection with answers, findings and photo → incident → work order with tasks and assignment → offline work → reconciliation → approval → close → handover | PASS | `workflow.test.ts`: three replicas over real RelayNet sessions on the loopback network |
| Offline reconciliation: partitioned replicas edit concurrently, reconnect, converge to identical state hashes; conflicts shown (priority highest, passport values kept) | PASS | `workflow.test.ts`; property test (25 runs, 4 replicas, random operations and delivery orders) |
| Approvals: separation of duties in commands and in the projection (forged events), concurrent approve/reject → rejection prevails | PASS | `workflow.test.ts`, `properties.test.ts`, e2e |
| Unauthorized operations refused (field user creating assets, deciding inspections, approving, restoring an asset) | PASS | `workflow.test.ts` (AuthzError) |
| Deferred evidence files: stored locally first, synced after reconnection, verified against the signed hash, acknowledged by peers; corrupt sender rejected | PASS | `workflow.test.ts`, `blobs.test.ts`, e2e (photo arrives in the other browser after WebRTC reconnect) |
| QR asset identification | PASS (image) | e2e: label canvas screenshot decoded in another browser opens the asset. Live camera: NOT RUN (no camera) |
| Unsynchronized changes shown and cleared after sync | PASS | e2e (offline banner, "not yet shared" marks, summary back to "confirmed") |
| TrustVault: re-verified histories, signed evidence packs verify offline, tampering detected | PASS | `trustvault.test.ts`, `workflow.test.ts`, e2e (history verdict, pack export) |
| Restart from persistence reproduces the state | PASS | `workflow.test.ts` (memory persistence); browser IndexedDB upgrade with new stores checked once with fake-indexeddb (probe, not kept as a test) |
| Phone viewport | PASS | e2e: 390 px, no horizontal scrolling in any section |
| Accessibility audit (axe), physical devices, real camera | NOT RUN | FO-10 open; no devices |

Defects found and fixed during this work: C-29 (sealed frames above 8192 base64 characters failed authentication), C-32 (local events never marked shared), FieldOps state lost when switching tabs, the relay test design flaw above. A test-generator bug in the day-arithmetic property (dates before 1970) was fixed in the test.

---

## RelayNet (ADR 0022), 2026-11-14

Same machine (i5-3320M, Windows 10, Node 26.5.0, headless Chromium 159 through Playwright). Raw output:
- [`2026-11-14-relaynet-tests.txt`](../test-reports/2026-11-14-relaynet-tests.txt): 25 tests.
- [`2026-11-14-relaynet-e2e.txt`](../test-reports/2026-11-14-relaynet-e2e.txt): 2 browser journeys.
- [`2026-11-15T16-15-11-verify.md`](../test-reports/2026-11-15T16-15-11-verify.md): `pnpm verify` on clean commit `d44ed79`, all steps PASS (12/12 Playwright tests).
- [`2026-11-15T15-47-19-verify.md`](../test-reports/2026-11-15T15-47-19-verify.md): the earlier run, where 3 identity journeys failed. Playwright's default 30 s test timeout ran out while the CPU-heavy RelayNet journey ran in parallel; the identity journeys then took 40-44 s. Timeouts were raised to 120 s per test and 15 s per assertion in `playwright.config.ts`.

| Requirement | Result | Evidence |
| --- | --- | --- |
| Transport adapter interface with requirement labels (internet, LAN, manual pairing, optical) | PASS | `transport.ts` `TRANSPORTS`; shown as badges on every transport card and session in `/field` |
| Handshake authentication, capability and limit negotiation, membership and removal checks, MITM key swap detected | PASS | `session.test.ts` |
| Malformed data: pre-auth junk closes the session (fuzz, 60 runs), post-auth violations quarantine the peer, oversized frames rejected unparsed | PASS | `session.test.ts` |
| Missing-event discovery (frontier), causal dependency recovery (WANT), dedup of replayed sealed frames, backpressure window, resume after a killed transfer | PASS | `sync.test.ts` |
| At least three isolated replicas under partitions, duplicated, reordered, dropped and corrupted packets, eventual reconnection | PASS | `sync.test.ts` property: 4 replicas (one viewer relay), 20 runs, each with a fixed hostile phase. Asserts that drops, duplicates, corruptions and retries occurred |
| Multi-hop store-and-forward without weakening authorization | PASS | relay with the `viewer` role forwards and cannot author (`sync.test.ts`); A→B→C over WebRTC (e2e) |
| Encrypted bundles: corruption (150 bit flips), truncation, forged signature, wrong key, decompression bombs (size and ratio), idempotent and order-independent import | PASS | `bundle.test.ts`; e2e: corrupted file rejected, valid file imported under browser offline mode |
| Single and animated multi-frame QR | PASS | `qr.test.ts` (render → jsQR, shuffled with duplicates, resume, digest mismatch, duration limit); e2e: the animated QR on one browser's screen captured as screenshots and decoded and imported by another, offline |
| Real WebSocket sync with an edge node that restarts (durable log, torn tail repaired, interior damage refused); UDP discovery | PASS | `edge.test.ts`; e2e edge journey |
| Offline sync between independent browser contexts | PASS with caveat | Bundle and QR ran under Playwright offline emulation (`navigator.onLine === false`). WebRTC cannot run under that emulation in Chromium (C-27), so it ran with every non-127.0.0.1 request aborted and host-only ICE candidates |
| Transport observability dashboard | PASS | e2e checks the sessions, peers, transfers, conflicts and dependency counters on `/field` Sync status |
| Physical devices | NOT RUN | No second device or camera was available. WebRTC across a LAN, camera QR scanning, mobile browsers and a cloud deployment are untested |

Defects found and fixed during this work:
- `Reconnector` lost its close hook, so replicas never redialed after a partition. Found by the property test.
- A stale invite stayed on screen, Import could run on a file that had not been read yet, and the animated QR was not paused at a known frame. Found by the Playwright tests.

---

## Ghost Kernel browser runtime (ADR 0021), 2026-11-14

Same machine as below. Raw output:
- [`docs/test-reports/2026-11-14-kernel-tests.txt`](../test-reports/2026-11-14-kernel-tests.txt): 40 tests, 5 files, all passing.
- [`docs/test-reports/2026-11-14-kernel-bench.md`](../test-reports/2026-11-14-kernel-bench.md): benchmarks.
- [`docs/test-reports/2026-11-15T11-40-39-verify.md`](../test-reports/2026-11-15T11-40-39-verify.md): repository-wide `pnpm verify` on clean commit `2a12757`, all steps PASS. Kernel lint, typecheck and tests ran uncached. Other packages were replayed from the Turbo cache because their inputs were unchanged.
- [`docs/test-reports/2026-11-15T11-32-55-verify.md`](../test-reports/2026-11-15T11-32-55-verify.md): the run before it, which failed lint on `bench/report.mjs` (`process` global). Fixed before commit.

**Storage caveat.** The test suite exercises Dexie on fake-indexeddb in Node. Real browser IndexedDB was exercised only by the benchmark, in headless Chromium 159. Firefox and Safari were not tested.

| Requirement | Result | Evidence |
| --- | --- | --- |
| Envelope fields, deterministic serialization (RFC 8785 key-order vector), strict header schema | PASS | `envelope.test.ts` |
| Signature verification and tampering: any single-character mutation of a serialized event is rejected (property, 300 runs). A tampered copy delivered first is quarantined without blocking the genuine event (property) | PASS | `envelope.test.ts`, `properties.test.ts` |
| Schema validation, event migrations (v1→v2 upcaster, original bytes untouched), unknown future types stored but not projected | PASS | `kernel.test.ts` |
| Append-only persistence, atomic commits, explicit store ownership (memory and Dexie adapters, same contract) | PASS | `persistence.test.ts` |
| Idempotent ingestion and duplicate delivery (P-IDEM-1) | PASS | `kernel.test.ts`, `properties.test.ts` |
| Out-of-order delivery buffered and released; Lamport inflation rejected; equivocation detected (P-TAMP-3) | PASS | `kernel.test.ts`, `properties.test.ts` |
| Concurrent updates and network partitions: 3 replicas across random partition phases converge to identical linearization and state hash. A fresh observer given a shuffled, duplicated, chunked delivery matches them (P-CONV-1/3, 25 runs) | PASS | `properties.test.ts` |
| Revocation during a partition: concurrent events SUSPECT on every replica and absent from read models (P-AUTHZ-2/3, 15 runs, at least one suspect event observed) | PASS | `properties.test.ts` |
| Deterministic replay: rebuild from empty and snapshot-seeded reopen give the same hash (P-REPL-1/3) | PASS | `properties.test.ts`, `persistence.test.ts` |
| No LWW for safety decisions: asset status most restrictive, incident severity highest, inspection result disputed, stale transitions rejected | PASS | `kernel.test.ts`, `properties.test.ts` (invariants over every generated run) |
| Optimistic local updates; recovery after interrupted writes (reservation completed once with the same id, key unavailable, commit failure rollback, tampered storage refused, drifted read models rebuilt) | PASS | `persistence.test.ts` |
| Automerge only for collaborative text: 3-editor convergence for any delivery order (P-CONV-2, 20 runs). Tampered, unbound or unauthorized envelopes never reach Automerge. Pending until authority arrives | PASS | `docs.test.ts` |
| Benchmarks of ingestion, projection rebuild and local queries with hardware record | DONE | bench report. Run 1 exposed an O(state) serialization on every commit, fixed before run 2 |

Defects found and fixed during this work:
- **Stale pending record.** An event buffered and released in one batch left a stale pending record, which was re-applied on reopen. Found by a property test.
- **Quarantine key spoofing.** A tampered copy could block the genuine event because quarantine was keyed by the claimed id.
- **Snapshot serialization on every commit.** Found by the benchmark.

Not verified:
- browsers other than Chromium
- storage quota exhaustion
- multi-tab access to one database
- the Node/SQLite full node, which is not implemented
- a sync transport
- Command Center integration

The security-reviewer and distributed-systems-engineer agents were not run on this change.

---

## Identity, tenancy and device trust (ADR 0020), 2026-11-14

Commit `8dcd1cc`. Same machine as below. The API now runs on Python 3.14. Raw output: [`docs/test-reports/2026-11-15T07-40-24-verify.md`](../test-reports/2026-11-15T07-40-24-verify.md) (all steps PASS on a clean tree), plus [`2026-11-14-identity-pytest.txt`](../test-reports/2026-11-14-identity-pytest.txt), [`2026-11-14-identity-e2e.txt`](../test-reports/2026-11-14-identity-e2e.txt) and [`2026-11-14-trust-vitest.txt`](../test-reports/2026-11-14-trust-vitest.txt). An earlier run, [`2026-11-15T07-26-39-verify.md`](../test-reports/2026-11-15T07-26-39-verify.md), failed two steps: a contracts test still pinned to the Phase 1 path list, and contract drift before the commit. Both are fixed in `8dcd1cc`.

**Database caveat.** PostgreSQL behavior was verified on PGlite (PostgreSQL 17.5 compiled to WebAssembly, via `pytest-pglite`), not on the PostgreSQL 18 Compose image. Docker is still unavailable. PGlite serves all client connections from one backend, so local tests and the e2e server use a single-connection pool without prepared statements. Production uses a normal pool. CI is configured to run the same tests on `pgvector/pgvector:0.8.7-pg18-trixie` but has not run yet.

| Requirement | Result | Evidence |
| --- | --- | --- |
| Registration, login, lockout, expired and revoked sessions, CSRF, session listing and revocation | PASS | `tests/identity/test_auth.py` |
| OIDC (PKCE, state single use, nonce, open-redirect guard) against a fake provider | PASS (EXPERIMENTAL: no real IdP) | `tests/identity/test_oidc.py` |
| Workspace creation, onboarding, resources, invitations (expired, revoked, reused, wrong email), role bindings, last-owner protection, privilege escalation refused | PASS | `tests/identity/test_members.py` |
| Cross-tenant access through API (404) and directly through RLS as `ghostrelay_app`, composite FK cross-tenant references rejected | PASS | `tests/identity/test_tenancy.py`, e2e cross-tenant test |
| Object storage key prefixes and NATS subject checks | PASS (moto S3; no NATS server) | `tests/test_tenant_boundaries.py` |
| Device enrollment: proof of possession, signature over other bytes, challenge burned after a failed proof, expired challenge, duplicate or malformed keys, unauthorized enroller, approval rules, revoked is terminal | PASS | `tests/identity/test_devices.py` |
| Device-signed requests: valid request, replayed nonce, stale/future timestamp, tampered body or path, wrong key, suspended device | PASS | `tests/identity/test_devices.py` |
| Offline grants: tier ≤1 only, TTL capped by policy, no capabilities beyond those held, expiry with skew, tampered or foreign grants, revocation during a partition, signed revocation lists (forged epoch rejected), key rotation | PASS | `tests/identity/test_grants.py` |
| TS verifier: cross-language vectors, single-character tampering (property), canonical JSON round trip (property), revocation epoch rollback protection, strict base64url | PASS | `packages/trust/src/trust.test.ts` (14 tests) |
| Audit chain: signatures, hash links, tamper detection, append-only trigger | PASS | `tests/identity/test_audit.py` |
| UI journeys in Chromium: signup → workspace → site → enroll browser (SAS) → offline grant verified locally → revoke → still valid on an uninformed verifier → rejected after list refresh → audit chain verified; invitation accepted in a second browser context, refused for a different email, single use; cross-tenant UI and API; unauthenticated redirect; 390 px mobile viewport without horizontal overflow | PASS (5/5 identity, 5/5 health) | `apps/web/e2e/identity.spec.ts` |

Defects found by the tests and fixed: base64url decoding accepted non-canonical encodings in both languages (fast-check property). Concurrent requests failed on PGlite (Playwright; harness-only).

Not verified: PostgreSQL 18 behavior, browsers other than Chromium (Safari and Firefox WebCrypto Ed25519, spike S-03), the software-key fallback in a browser, a real OIDC provider, NATS permission enforcement on a server, CI. A separate security review agent was not run on this change.

---

# Phase 1 Infrastructure: Verification Report

Date: 2026-11-14. Machine: Windows 10 (19045), Intel Core i5-3320M (4 threads), 7.9 GB RAM, Node 26.5.0, pnpm 11.18.0, uv 0.8.3, Python 3.13.1, Docker CLI 29.9.2 / Compose 5.6.1.

This document summarizes what was verified, how, and what was **not** verified. Raw output for the recorded run is in [`docs/test-reports/2026-11-14T16-39-06-verify.md`](../test-reports/2026-11-14T16-39-06-verify.md). Nothing here is extrapolated from CI. CI has not run yet because the repository has not been pushed.

## Verified on this machine

| Requirement | Result | Evidence |
| --- | --- | --- |
| Formatting (Prettier) | PASS | verify report, step "format check" |
| Lint: ESLint strict type-checked (domain, contracts), eslint-config-next (web), ruff (API) | PASS | verify report, step "lint" |
| Type checking: `tsc` strict (incl. `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), `mypy --strict` | PASS | verify report, step "typecheck" |
| Unit + property tests: Vitest 8 (domain, 2 fast-check properties at 1000/500 runs), 3 (contracts), 8 (web); pytest 25 (API) | PASS | verify report, step "unit tests" |
| Build: Next.js production build, `uv sync --locked` | PASS | verify report, step "build" |
| Shared contracts: FastAPI OpenAPI regenerated, TS types regenerated, no drift vs commit | PASS | verify report, step "contracts up to date" |
| Compose file valid with all profiles and `.env` interpolation (`docker compose config`) | PASS | verify report, step "compose config valid" |
| End-to-end health: FastAPI + built Next.js started by Playwright. API `/health`, API `/ready` (deps disabled), web `/api/health`, web `/api/ready` reaching the API, Command Center page rendering live status in Chromium | PASS (5/5) | verify report, step "e2e health" |
| Bootstrap creates `.env` with random secrets, never overwrites, `.env` is gitignored | PASS | `git check-ignore -v .env` → `.gitignore:4:.env` |
| `.kiro/` committed and not ignored | PASS | committed in `90a9d49`. Pre-commit and CI checks exist |
| Clean checkout install: fresh `git clone`, `bootstrap` (frozen pnpm install, `uv sync --locked`, `.env` generation), then `typecheck`, `build`, `test` | PASS (exit 0. TS 19 tests, Python 25 tests) | [`docs/test-reports/2026-11-14-clean-checkout.md`](../test-reports/2026-11-14-clean-checkout.md) |

## Not verified on this machine (blocked)

The Docker Desktop engine never became ready in about 3 hours, including after one Docker Desktop restart. The last check returned `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`. The WSL2 VM kernel log shows soft lockups and constant memory reclaim, which is consistent with the machine's resources (0.6 GB free RAM during builds, 3.6 GB free on `C:`). Details and recommendations are in `docs/blockers.md`.

Therefore the following were **not run** and are **not verified**:

| Requirement | Status | How it will be verified |
| --- | --- | --- |
| Containers start per Compose profile (Postgres/pgvector, Redis, NATS JetStream, Mosquitto, SeaweedFS, OTel Collector, Jaeger, Prometheus, Grafana) | NOT RUN | `pnpm infra:up <profiles>` locally once Docker works. CI `integration` job |
| Healthchecks of each service (pg_isready, redis-cli ping, NATS `/healthz?js-enabled-only=true`, mosquitto_sub, SeaweedFS `/cluster/status`, Prometheus `/-/ready`, Grafana `/api/health`) | NOT RUN | same |
| Database migrations against real PostgreSQL (upgrade, downgrade, upgrade round trip) and pgvector distance query | NOT RUN | `services/api/tests/integration/test_infrastructure.py` |
| Service connectivity probes reporting `up` for all five dependencies after `pnpm infra:init` | NOT RUN | same |
| API container image build (`app` profile) | NOT RUN | `docker compose --profile app build` |
| Observability pipeline (API traces to Jaeger, metrics to Prometheus) | NOT RUN, and API export is off by default | manual check with `GR_OTEL_ENDPOINT` set. Labeled EXPERIMENTAL in the capability matrix |
| GitHub Actions workflow | NOT RUN | first push to GitHub |
| Pre-commit hooks executing (gitleaks needs its hook environment built) | NOT RUN | `pre-commit run --all-files` |
| Kiro hooks firing | NOT RUN | hooks become active at next Kiro session start |

Some details were written from documentation and have not been exercised. They are likely places for first-run fixes:
- PostgreSQL 18 image volume path (`/var/lib/postgresql`). The official 18.x images changed the data directory layout.
- Mosquitto entrypoint ownership of the generated password file.
- SeaweedFS all-in-one flags (`weed server -s3 -s3.config=...`) and the identities JSON format.
- The `aiomqtt` probe connect/disconnect path and the `nats-py` JetStream stream info call.

## Notes on the recorded run

- Turborepo replayed cached logs for tasks whose inputs had not changed since an earlier full, uncached run on the same commit (`17 successful, 17 total, 0 cached`, 9m58s). Cache replays are labeled `cache hit, replaying logs` in the raw output.
- Machine speed: the uncached lint/typecheck/test/build run took about 10 minutes. The Next.js production compile took about 2 minutes.
