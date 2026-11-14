# Development Setup

This guide sets up the GhostRelay monorepo and its optional hub-tier infrastructure (ADR 0019).

## 1. Prerequisites

| Tool | Version used on 2026-11-14 | Required | Install |
| --- | --- | --- | --- |
| Node.js | 26.x (Active LTS). 24.x works | yes | https://nodejs.org |
| pnpm | 11.18.0 (`packageManager` in `package.json`) | yes | `npm install -g pnpm@11.18.0` or Corepack |
| uv | 0.8.3 or newer | yes | https://docs.astral.sh/uv/getting-started/installation/ |
| Python | 3.13 (uv installs it if missing) | via uv | `uv python install 3.13` |
| Docker Engine + Compose v2 | Docker 29.x, Compose 5.x | for infrastructure only | Docker Desktop or Docker Engine |
| pre-commit | 4.x | recommended | `uv tool install pre-commit` |

`pnpm doctor` reports what is installed and whether the Docker daemon is reachable.

## 2. Bootstrap (reproducible)

```bash
git clone <repo> ghostrelay && cd ghostrelay
pnpm bootstrap                 # checks tools, creates .env with random secrets, installs deps, installs git hooks
pnpm bootstrap -- --with-browsers   # additionally installs Playwright Chromium for e2e tests
```

`pnpm bootstrap` is idempotent. It never overwrites an existing `.env`. Installs use the committed lockfiles (`pnpm install --frozen-lockfile`, `uv sync --locked`), so a clean checkout gets the same dependency versions.

## 3. Repository layout

| Path | What |
| --- | --- |
| `apps/web` | Next.js 16 Command Center (scaffolded with `create-next-app`) |
| `services/api` | FastAPI hub API (scaffolded with `uv init --package`), Alembic migrations |
| `packages/domain` | Shared TypeScript domain schemas (Zod): capability labels, health, errors, profiles |
| `packages/contracts` | OpenAPI document generated from FastAPI, generated TS types, typed client |
| `packages/config` | Shared `tsconfig` and ESLint flat config |
| `infra/` | Docker Compose stack and service configuration |
| `scripts/` | bootstrap, doctor, infra wrapper, verify, contract drift check |
| `.kiro/` | Steering, specs, custom agents, hooks (must stay committed) |

## 4. Infrastructure with Compose profiles

All services are optional and start per profile. Ports bind to `127.0.0.1` only.

| Profile | Service | Image | Host port |
| --- | --- | --- | --- |
| `postgres` | PostgreSQL 18 + pgvector | `pgvector/pgvector:0.8.7-pg18-trixie` | 5432 |
| `redis` | Redis | `redis:8.8.4-alpine` | 6379 |
| `nats` | NATS with JetStream | `nats:2.15.3-alpine` | 4222, monitor 8222 |
| `mqtt` | Mosquitto (auth required) | `eclipse-mosquitto:2.1.2-alpine` | 1883 |
| `s3` | SeaweedFS S3 gateway | `chrislusf/seaweedfs:4.53` | 8333 |
| `observability` | OTel Collector, Jaeger, Prometheus, Grafana | `otel/opentelemetry-collector-contrib:0.165.0`, `jaegertracing/jaeger:2.23.0`, `prom/prometheus:v3.16.0`, `grafana/grafana:13.2.6` | 4317/4318, 16686, 9090, 3001 |
| `app` | Containerized API plus its dependencies | built from `services/api/Dockerfile` | 8001 |
| `all` | Everything except `app` | | |

```bash
pnpm infra:up                     # profiles from GR_COMPOSE_PROFILES in .env
pnpm infra:up postgres redis      # only these
pnpm infra:up all                 # everything including observability
pnpm infra:ps                     # status
pnpm infra:logs [service]         # logs
pnpm infra:down                   # stop (keep data)
pnpm infra:down -- --volumes      # stop and delete data volumes
pnpm infra:config                 # validate the compose file
```

The wrapper runs `docker compose -f infra/compose.yaml --env-file .env --profile ... up -d --wait`. You can run the same command directly.

**Why SeaweedFS and not MinIO:** the MinIO community repository was archived in April 2026 and prebuilt community images stopped being published (ADR 0019). The code uses only the S3 API, so the server is replaceable.

## 5. Configuration and environment profiles

- All services read `GR_*` variables. The API also loads `.env` and `.env.<profile>` from the repo root (later overrides earlier). `.env.example` documents every variable.
- `GR_ENV` selects the profile: `local`, `test`, `ci`, `staging`, `production`.
- `GR_ENABLED_DEPENDENCIES` lists what the API must reach (`postgres,redis,nats,mqtt,s3`). Enabling a dependency without its settings fails at startup. Disabled dependencies are never contacted and show as `disabled` in `/ready`.
- Hardened profiles (`staging`, `production`) reject `GR_DEBUG=true`, non-JSON logs, wildcard CORS, and missing, weak or short (< 16 chars) secrets for enabled dependencies. The web app rejects debug logging and non-HTTPS API URLs in those profiles.
- Error messages from configuration validation name the variable, never its value.
- `uv run --directory services/api ghostrelay-api check-config` prints the validated, non-secret configuration.

## 6. Database migrations (Alembic)

```bash
pnpm db:migrate                         # upgrade to head
pnpm db:downgrade                       # one step back (pass a revision for more)
pnpm db:revision -- -m "add something"  # autogenerate a new revision
```

Rules: every migration needs a working `downgrade()`. Integration tests run an upgrade, downgrade, upgrade round trip. Hub tables are derived data (ADR 0019). Each table carries a `DERIVED` comment and must be rebuildable from the ledger.

`/ready` reports Postgres as `down` with an actionable message if migrations are pending.

## 7. Running the apps

```bash
pnpm dev    # API on http://127.0.0.1:8000 (/docs for Swagger in local), web on http://127.0.0.1:3000
```

| Endpoint | Meaning |
| --- | --- |
| `GET /health` (API), `GET /api/health` (web) | Liveness. Never touches dependencies |
| `GET /ready` (API) | Probes enabled dependencies concurrently with timeouts. 200 ready, 503 not ready |
| `GET /api/ready` (web) | Reports the hub API as a dependency. The web stays `ready` (marks the API `degraded`) when the API is down, because the UI must keep working offline |
| `GET /v1/info` (API) | Non-secret service info and capability label |

Logs are structured JSON (`GR_LOG_FORMAT=json`) or console in local. Each request carries an `x-request-id` (echoed or generated). Keys that look like secrets are redacted. Telemetry export is off unless `GR_OTEL_ENDPOINT` is set (start the `observability` profile and set `GR_OTEL_ENDPOINT=http://127.0.0.1:4318`).

## 8. Quality checks

| Command | What it runs |
| --- | --- |
| `pnpm lint` | ESLint (strict type-checked) on TS packages, ruff on Python |
| `pnpm typecheck` | `tsc` on TS packages, `mypy --strict` on Python |
| `pnpm test` | Vitest (incl. fast-check properties), pytest unit tests |
| `pnpm build` | Next.js production build, `uv sync --locked` |
| `pnpm format` / `format:check` | Prettier |
| `pnpm contracts:generate` / `contracts:check` | Regenerate OpenAPI + TS types, fail on drift |
| `pnpm --filter @ghostrelay/api test:integration` | Real-infrastructure tests (needs `pnpm infra:up`) |
| `pnpm e2e` | Playwright: starts the API (no deps) and the built web app, checks health end to end |
| `pnpm verify` | Runs all of the above in order and writes a raw report to `docs/test-reports/` |
| `pnpm verify -- --infra` | Also starts infrastructure, migrates, initializes and runs integration tests |

Pre-commit hooks: whitespace/YAML/JSON/TOML checks, private-key detection, gitleaks, ruff, prettier, and a guard that fails if `.kiro/` becomes gitignored.

CI (`.github/workflows/ci.yml`): TypeScript, Python, integration with Compose, Playwright e2e, gitleaks, Kiroween compliance.

## 9. Kiro automation

- Custom agents in `.kiro/agents/`: `architecture-reviewer`, `distributed-systems-engineer`, `security-reviewer`, `ai-engineer`, `frontend-engineer`, `qa-engineer`, `infrastructure-engineer`. Reviewer agents are read-only by permission rules.
- Hooks in `.kiro/hooks/`: typecheck on TS save, ruff on Python save, Compose validation on infra save, secret scan on config save, `.kiro` gitignore guard, evidence reminder after spec tasks.

## 10. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `docker info` hangs or "cannot connect to the docker API" | Start Docker Desktop and wait for "Engine running". On Windows check `wsl -l -v` shows `docker-desktop Running`. Restart Docker Desktop if the engine never becomes ready |
| `/ready` shows `migrations pending` | `pnpm db:migrate` |
| `/ready` shows `stream ... missing` or `NoSuchBucket` | `pnpm infra:init` |
| Port already in use | Change `GR_*_PORT` in `.env` (and the matching URL) |
| `Invalid configuration: ...` at API start | The message names the variable to fix |
| uv warns "Failed to hardlink files" | Harmless (cache and project on different drives). Set `UV_LINK_MODE=copy` to silence |
