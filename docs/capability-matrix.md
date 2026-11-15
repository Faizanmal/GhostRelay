# Capability Matrix

Labels: `REAL`, `SIMULATED`, `EXPERIMENTAL`, `UNIMPLEMENTED`. Update with every change. Do not mark `REAL` without linked test evidence in `docs/test-reports/`.

Last updated: 2026-11-14 (identity, tenancy and device trust foundation, ADR 0020). Product modules other than the identity foundation are not implemented yet.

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

## Product modules

| Module | Status | Evidence | Notes |
| --- | --- | --- | --- |
| Ghost Kernel | EXPERIMENTAL | `docs/test-reports/2026-11-14-kernel-tests.txt`, `2026-11-14-kernel-bench.md` | Browser runtime (`packages/kernel`, ADR 0021) is REAL per the rows below. Not yet wired into the Command Center. No sync transport. The Node/SQLite full node is UNIMPLEMENTED |
| RelayNet | UNIMPLEMENTED | - | |
| GhostMind | UNIMPLEMENTED | - | |
| TwinForge | UNIMPLEMENTED | - | |
| FlowEngine | UNIMPLEMENTED | - | |
| TrustVault | UNIMPLEMENTED | - | |
| TimeMachine | UNIMPLEMENTED | - | |
| Blackout Labs | UNIMPLEMENTED | - | |
| Command Center | EXPERIMENTAL | e2e | Account, workspace, member, device, session and audit screens. No operational monitoring screens yet |
| Knowledge Hub | UNIMPLEMENTED | - | `kb_chunks` table (pgvector) exists. No ingestion or retrieval |
| FieldOps | UNIMPLEMENTED | - | |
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
| Database migrations (Alembic, pgvector) | see report | integration tests (need Docker) |
| Compose services and profiles | see report | integration tests (need Docker) |
| Observability stack (OTel, Jaeger, Prometheus, Grafana) | EXPERIMENTAL | Configured. Telemetry export from the API is off by default |
| CI workflow | UNIMPLEMENTED until first run on GitHub | `.github/workflows/ci.yml` (not yet executed: repository not pushed) |
