# Capability Matrix

Labels: `REAL`, `SIMULATED`, `EXPERIMENTAL`, `UNIMPLEMENTED`. Update with every change. Do not mark `REAL` without linked test evidence in `docs/test-reports/`.

Last updated: 2026-11-14 (Phase 1 infrastructure foundation). No product module is implemented yet.

## Product modules

| Module | Status | Evidence | Notes |
| --- | --- | --- | --- |
| Ghost Kernel | UNIMPLEMENTED | - | |
| RelayNet | UNIMPLEMENTED | - | |
| GhostMind | UNIMPLEMENTED | - | |
| TwinForge | UNIMPLEMENTED | - | |
| FlowEngine | UNIMPLEMENTED | - | |
| TrustVault | UNIMPLEMENTED | - | |
| TimeMachine | UNIMPLEMENTED | - | |
| Blackout Labs | UNIMPLEMENTED | - | |
| Command Center | UNIMPLEMENTED | - | Next.js shell with a live status panel exists. No product screens |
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
