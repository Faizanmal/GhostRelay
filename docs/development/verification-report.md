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
