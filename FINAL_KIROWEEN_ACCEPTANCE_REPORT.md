# GhostRelay: Final Kiroween Acceptance Report

Audit: 2026-12-03, independent of the original build sessions. Two rounds: first verification, then fix and retest.
Machine: Intel Xeon W-2133 (12 threads), 31.7 GB RAM, Windows 10.0.26300, Node 26.13.1, pnpm 11.18.0, uv 0.13.9, Docker 29.9.3. An unrelated Unity build ran on the same machine during parts of the audit.
Raw output for every number below is in `docs/test-reports/` (section 11). Nothing was submitted to Devpost.

## 1. Verdict

**GO for submission once the demo video is public on YouTube and its link is in `README.md` and on Devpost.** Every other blocker found by the audit is closed or documented with a sound alternative.

Conditions and caveats a judge should know:

- 11 of the 13 modules have code. Ghost SDK and Edge Runtime are UNIMPLEMENTED, and the docs say so.
- No real LLM, embedding model, physical device or second machine was used. All telemetry and the Blackout Labs network are SIMULATED and labeled.
- **Data loss during the audit:** running the project's own infrastructure integration tests emptied the local Compose PostgreSQL database (D-10). The cause is fixed; the data is not recoverable.

## 2. Implemented versus claimed

| Earlier claim | Finding | Now |
| --- | --- | --- |
| "13 integrated modules, fully functional" | False: Ghost SDK and Edge Runtime have no code; Blackout Labs had no UI or transport | README says 11 of 13 have code; Blackout Labs has a working lab (section 4) |
| "523/523 tests passing" | Arithmetic error in an agent summary: the cited raw run had 405 + 213 = 618 | 633 unit tests (416 TypeScript + 217 Python) and 27 E2E journeys pass, cited to raw reports |
| "Security audit PASSED, no high CVEs" | False: 1 critical (cross-spawn) | Critical fixed; 2 moderate remain in eslint tooling |
| "Blackout Labs: rollback verified" | False: the watchdog left faults on, and `restore()` always reported success | Fixed and tested (D-3) |
| "Setup tested on a clean machine" | No evidence | Not claimed. Compose services, migrations and readiness were verified on this machine |
| Kiro usage: 15 specs, 7 agents, 6 hooks, steering | True as files; Blackout task list was not ticked | Blackout `tasks.md` reflects real status; ADRs 0029–0031 added (0029 and 0030 were cited but missing) |

The superseded agent-written status reports and summaries (including the four `docs/test-reports/` summaries with the wrong totals) were removed from the repository; they remain in git history before commit `4a76924`.

## 3. Test results (final)

| Suite | Result | Evidence |
| --- | --- | --- |
| `pnpm verify`: format, lint, typecheck, unit tests, build, contracts, compose config, E2E | All 8 steps PASS | `2026-12-02T23-16-24-verify.md` (UTC timestamp), `2026-12-03-final-verify-console.txt` |
| TypeScript unit and property tests, uncached (`turbo --force --concurrency=3`) | 416/416 in 1 min 30 s | `2026-12-03-ts-unit-forced-concurrency3.txt` |
| Python API tests | 217 passed (4 integration tests deselected by default) | `2026-12-03-api-tests-final.txt` |
| Infrastructure integration tests (Compose PostgreSQL 18 + pgvector, Redis, NATS, MQTT, SeaweedFS) | 4/4 after fix (first run 3/4) | `2026-12-03-infra-integration-after-fix.txt`, `2026-12-03-infra-integration.txt` |
| E2E, main config | 17/17 in the final verify; one intermittent Knowledge Hub failure in a later run (D-13) (health, identity, invitations, tenant isolation, FieldOps offline journey, Knowledge Hub, three-browser RelayNet sync, edge node restart, Blackout Labs) | verify report above |
| E2E, twin config | 10/10 (TwinForge, FlowEngine, GhostMind, TrustVault verifier) | `2026-12-03-final-e2e-twin-flows-mind-verify.txt` |
| Blackout Labs | 65/65, including three experiments on real kernels | `2026-12-03-blackout-lab-tests.txt` |
| Independent three-replica test (audit-written) | PASS | `2026-12-03-acceptance-three-replica.txt` |
| API isolation and abuse probe (audit-written, live API) | 42 PASS, 2 FAIL at first run; both FAILs fixed (rate limit, CSP) | `2026-12-03-acceptance-api-isolation.txt`, `2026-12-03-ratelimit-tests.txt`, `2026-12-03-csp-nonce-check.txt` |
| GitHub Actions CI on Linux (6 jobs; API, E2E and integration on PostgreSQL 18) | All 6 PASS on `848ed8b` | https://github.com/Faizanmal/GhostRelay/actions/runs/47109552042. The first run on `78d369f` failed: `astral-sh/setup-uv@v10` does not exist (pinned to v10.4.2), and gitleaks found 2 false positives (the cipher name quoted in docs; exact fingerprints in `.gitleaksignore`; `2026-12-03-gitleaks-history.txt`: 32 commits, no leaks) |
| UI audit, axe-core, 14 routes at 1440 px and 390 px | Before: serious violations on 13 of 14 routes. After: none; no horizontal overflow | `2026-12-03-acceptance-ui-audit.txt`, `...-after-fix.txt`, `2026-12-03-lab-ui-audit.txt` |

Not run: tests on a phone or a second machine, a real LLM or embedding model, a GPU render, a load test.

## 4. Distributed-systems verification

All in one OS process or same-machine browsers. Nodes are real Ghost Kernels with their own Ed25519 keys and signed hash-chained ledgers, and they sync over real RelayNet sessions (X25519 handshake, XChaCha20-Poly1305 frames). Only the network between them is in memory.

- **Audit-written three-replica test** (`packages/relaynet/src/acceptance.test.ts`):
  - Covers an online baseline, a total partition, concurrent offline writes on all three replicas (including the same incident id on two of them), and an offline authorization refusal.
  - Hostile input is rejected: a tampered payload is quarantined with "payload digest mismatch", and a corrupted signature, an unadmitted device, and reversed and duplicated delivery are all handled.
  - The network then heals under 20% drop, 25% duplication and 10% corruption.
  - Result: identical event order and state hash on all replicas, every authored event present, the same-record conflict resolved identically, and none of the hostile events in the read model.
- **Blackout Labs `/lab`**:
  - Site Partition and Heal isolates one site from both others. In the browser run that produced the demo video, the nodes diverged while faulted and converged 3150 ms after the faults were removed. The isolated site holds fewer events while faulted, which the test now asserts.
  - Flapping Link and Duplicate/Reorder Storm also pass.
  - Abort removes the faults and the run is reported as FAIL.
  - Scenarios needing clock, inference, sensor or revocation faults are shown as not runnable.
- **Existing suites:** a 4-replica fault property (20 runs) and a three-browser sync over bundle file, animated QR and WebRTC multi-hop both pass.

## 5. Product experience

- The home page shows live status, the modules (now including Blackout Labs) and honest labels.
- Accent text now uses `#a78bfa` (about 7:1 contrast) instead of `#7c3aed` (3.4:1). Filled buttons use white text.
- On the Nodes, Incidents and Approvals sample screens, the detail card scrolls into view when it opens, and the filter box only appears where it filters.
- Validation errors are announced again (`role="alert"` restored).
- Remaining: the sample screens are still sample data (labeled SIMULATED). Authenticated FieldOps, Twin and Knowledge screens were not axe-scanned. No assistive-technology test was run.

## 6. Defects

| ID | Severity | Defect | Status |
| --- | --- | --- | --- |
| D-1 | High | `ErrorText` lost `role="alert"`; the FieldOps E2E failed | Fixed, retested (E2E 17/17, verify 3/3) |
| D-2 | High | Critical cross-spawn advisory | Fixed by pnpm override to 7.1.2 |
| D-3 | High | Blackout watchdog left faults active; `restore()` always "verified"; aborted or assertion-less runs could pass | Fixed: the watchdog removes faults, restoration is verified by a probe, a run passes only if verified with all assertions passing |
| D-4 | Medium | No CSP | Fixed: nonce CSP with `strict-dynamic` (ADR 0031), 0 violations on 8 pages and during a lab run; an injected inline handler is blocked |
| D-5 | Medium | No per-client rate limit on login and signup | Fixed for a single process: 429 with `Retry-After`, 4 tests. Redis and real client IPs behind the web proxy are in `docs/blockers.md` |
| D-6 | Medium | Contrast and link-in-text-block violations on every route | Fixed (axe-core clean) |
| D-7 | Medium | Uncached parallel unit runs timed out | Fixed: cause was oversubscription (ten vitest pools at once); `pnpm test` uses `--concurrency=3` |
| D-8 | Low | Blackout `bench` script pointed to a missing file | Removed |
| D-9 | Low | Stale spec checkboxes, contradictory status docs, missing ADRs 0029 and 0030 | Fixed (section 2) |
| D-10 | **High (data loss)** | The migration roundtrip integration test downgraded the database configured in `.env` to `base`. Running it emptied the local Compose database (users, workspaces, audit log, knowledge documents) | Fixed: the test uses a scratch database it creates and drops. Migration 0002 no longer fails when the cluster-wide role is shared. A new steering rule forbids destructive tests on the configured database. **The data is lost; there was no backup** |
| D-11 | Medium | Blackout "Site Partition and Heal" cut one link of three, so the third node relayed around it; no-data-loss checked only 2 of 3 nodes | Fixed: the whole site is isolated, and every node in scope is checked |
| D-14 | High (CI) | CI could not start: `setup-uv@v10` is not a published tag; gitleaks flagged two false positives in history | Fixed: pinned to v10.4.2; reviewed fingerprints ignored; CI green |
| D-13 | Low | Intermittent: the Knowledge Hub E2E journey failed once (`kb-ws-name` not visible within 15 s after opening the workspace) in `2026-12-03T08-19-02-verify.md`, a run made during the video recording. It passed in every other run today, including 12/12 in `2026-12-03-knowledge-e2e-repeat6.txt`. Signup had succeeded, so the rate limit is not the cause; the root cause is not established | Open, documented |
| D-12 | Low | 7 unused imports in the field runtime and sample screens (registration had moved to the TimeMachine composition) | Removed; web lint has 0 warnings |

## 7. Security findings

- **Passing:**
  - Unauthenticated requests get 401. A foreign tenant gets 404 on 11 read endpoints and on rename, upload, invite and search.
  - A missing or wrong CSRF token gets 403. Knowledge search never crosses tenants.
  - Hostile uploads are rejected with 422: traversal and NUL filenames, oversize text, bad base64, unknown fields.
  - Login responses don't reveal whether an account exists. Weak passwords are rejected. Logout ends the session.
  - The audit chain verifies.
  - Headers: CSP (nonce), nosniff (web and API), X-Frame-Options DENY, Referrer-Policy no-referrer, Permissions-Policy.
  - No secret patterns in tracked files, and `.env` is ignored.
- **Open:**
  - `style-src 'unsafe-inline'` and an open `connect-src`.
  - The rate limiter is per process, and browsers share the proxy's key, so one client can exhaust the failed-login budget for everyone for up to 5 minutes.
  - A file named `.pdf` with non-PDF bytes is accepted for queueing; whether the worker rejects it was not checked.
  - 2 moderate advisories in eslint tooling.
  - The XSS payload corpus from the threat model (ST-WEB) was not run.

## 8. Performance (measured, single machine, no concurrency load)

| Measure | Result |
| --- | --- |
| Kernel ingest of 5,000 signed events, strict noble Ed25519 | 343 events/s (memory and Dexie) |
| Same with the WebCrypto verifier (EXPERIMENTAL) | 4,905 events/s |
| Local append | p50 1.07 ms, p95 1.94 ms (memory); p50 1.83 ms, p95 3.48 ms (Dexie) |
| Rebuild of 5,000 events | 112 ms (memory), 156 ms (Dexie) |
| API `GET /health`, 300 requests | p50 2.8 ms, p95 4.2 ms |
| Signup (Argon2id) | 116–130 ms |
| Lab convergence after removing a site partition (browser, demo run) | 3150 ms |
| Uncached TypeScript unit suite | 1 min 30 s |

Raw output: `2026-12-03-acceptance-kernel-bench-results.json`, `2026-12-03-acceptance-api-latency.txt`. The repo's 3D frame rate (12.9–15.6 fps) is a software-rasterizer floor, not a GPU result.

## 9. Hackathon readiness

My scores (1–10) are judgments from the verified evidence, not measurements.

| Criterion | Score | Basis |
| --- | --- | --- |
| Potential impact | 8 | Outage operations is a real problem. Offline-first FieldOps with signed history and peer sync works end to end |
| Technological implementation and Kiro usage | 8 | Signed causal ledger, strict Ed25519, property tests, multi-transport sync, lab on real nodes. 15 specs, 7 agents, 6 hooks, 31 ADRs, a dated evidence log, and steering that was corrected from audit findings. Minus: SDK and Edge Runtime missing |
| Design and usability | 7 | Consistent UI, axe-clean, phone layouts verified, honest labels. Sample screens remain |
| Innovation | 8 | Ledger plus CRDT split, QR/file/WebRTC sync, verifiable evidence packs, AI behind human approval, outage lab on real nodes |
| Presentation | 6 → 7 once public | The 1:22 demo is clear, captioned and honest. It doesn't show Kiro, and its first frame shows `hub-api degraded` (recorded against the test server) |

**Submission checklist**

1. Upload `out/kiroween/GhostRelay-Kiroween-2026-Demo.mp4` to YouTube as public; put the link in `README.md` (Demo section) and on Devpost. Optional: re-record the first shot with the API on the local profile, and add 15–20 s showing `.kiro/`.
2. CI is green on `main` (section 3). Check it again after any further push.
3. Confirm eligibility (O-2 in `docs/blockers.md`) and re-read the Devpost Rules tab.

## 10. Remaining limitations

- Ghost SDK and Edge Runtime are UNIMPLEMENTED.
- GhostMind has run only on scripted test models, and Knowledge Hub only with lexical embeddings.
- Blackout Labs:
  - The network is SIMULATED, and the multi-process rig and netem are not built.
  - Runs are not yet written to the ledger as signed events.
  - The T3 approval path for non-lab nodes does not exist.
- Field users are limited to their assigned work in the command layer only (C-34). Human-device attestation for approvals is not implemented.
- No test on physical devices, across a LAN, or with camera QR scanning.
- Pages are rendered per request (required for nonce CSP), so there is no static prerendering.

## 11. Evidence locations (`docs/test-reports/` unless noted)

- **Baseline:** `2026-12-03-acceptance-baseline-verify-console.txt`, `2026-12-02T19-00-49-verify.md`
- **Final:**
  - `2026-12-02T23-16-24-verify.md`, `2026-12-03-final-verify-console.txt`
  - `2026-12-03-ts-unit-forced-concurrency3.txt`, `2026-12-03-api-tests-final.txt`
  - `2026-12-03-final-e2e-twin-flows-mind-verify.txt`
  - `2026-12-03-infra-integration.txt` (first run, includes the destructive test), `2026-12-03-infra-integration-after-fix.txt`
- **Distributed:** `2026-12-03-acceptance-three-replica.txt`, `2026-12-03-blackout-lab-tests.txt`, `2026-12-03-lab-e2e.txt`
- **Security:** `2026-12-03-acceptance-api-isolation.txt`, `2026-12-03-ratelimit-tests.txt`, `2026-12-03-csp-nonce-check.txt`, `2026-12-03-acceptance-pnpm-audit.txt` (before the override)
- **UI:** `2026-12-03-acceptance-ui-audit.txt`, `2026-12-03-acceptance-ui-audit-after-fix.txt`, `2026-12-03-lab-ui-audit.txt`, `ui-audit/*.png`
- **Performance:** `2026-12-03-acceptance-kernel-bench-results.json`, `2026-12-03-acceptance-api-latency.txt`
- **Docs:** `docs/capability-matrix.md`, `docs/blockers.md`, `docs/evidence/kiro-usage.md`, ADRs 0029–0031, `.kiro/specs/blackout-labs/tasks.md`, `.kiro/steering/testing-and-honesty.md`
- **Audit tools:** `scripts/acceptance/api_isolation.py`, `apps/web/acceptance-ui.mjs`, `packages/relaynet/src/acceptance.test.ts`
