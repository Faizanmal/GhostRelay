# ADR 0032 — Single-VPS deployment: Caddy, Docker Compose, same-origin API

Status: Accepted (2026-12-04). Refines ADR 0019 (hub tier) and ADR 0031 (CSP and rate limits).

## Context

The submission needs an optional hosted demo on one small virtual machine with a domain the owner controls. The development Compose file (`infra/compose.yaml`) publishes data-service ports and runs the API in the `local` profile, so it is not fit for a public host. Images must build from a clean clone with no local state.

## Decision

1. **Topology.** `infra/compose.prod.yaml` (project `ghostrelay-prod`, separate volumes): Caddy 2.11.9 on ports 80 and 443 → `web` (Next.js standalone, Node 26.14.0) → `api` (FastAPI, Python 3.14.10) → PostgreSQL 18 + pgvector 0.8.7. A one-shot `migrate` service runs Alembic before the API starts. Redis, NATS, MQTT, S3 and the observability stack are left out: no code path in the demo needs them (`GR_ENABLED_DEPENDENCIES=postgres`). Versions checked against Docker Hub on 2026-12-03.
2. **Same-origin API.** The browser talks only to the web app; its `/hub/v1/*` proxy forwards to the API on the private network, so the API is never published and session cookies stay first-party (`__Host-`, `Secure`).
3. **Production profile, secrets generated.** `GR_ENV=production` for both services. `scripts/deploy/make-env.sh` generates the database password and the 32-byte key-encryption key, refuses to overwrite an existing file, and the file is git-ignored.
4. **One narrow exception to "https only".** The web app's production mode required an https API URL, which a container-network address cannot satisfy. It now accepts plain http only for single-label service names such as `api` (traffic never leaves the host). Dotted names, IP addresses, `localhost` and IPv6 literals still need https (`apps/web/src/lib/env.test.ts`).
5. **Signup closed by default** (`GR_SIGNUP_ENABLED=false`). The demo account is created once with signup open for a short window.
6. **Standalone output only when building the image** (`GR_BUILD_STANDALONE=1`), so local runs, CI and the E2E suite keep `next start`.
7. **Backups and restore are scripts, tested.** `backup.sh` (custom-format `pg_dump`, verified, 7 days); `restore.sh` (refuses without `--i-understand` and on an unreadable file, creates the cluster-wide role that dumps do not contain).

## Defects found by testing this decision (all fixed)

- The API image could not start: `config.py` read `Path(__file__).parents[4]`, which does not exist at `/app/src/ghostrelay_api/config.py` (IndexError at import).
- First-boot race: the PostgreSQL image runs a temporary socket-only server during initialization, so a socket `pg_isready` reported healthy and the migration got "connection refused". The healthcheck now uses TCP (`-h 127.0.0.1`). The development Compose file has the same check and was left unchanged.
- A restore onto a fresh server failed without the `ghostrelay_app` role (found by restoring into a throwaway server).

## Consequences

- Evidence: `docs/test-reports/2026-12-03-deploy-*` (image builds, clean-clone deploy, smoke, flow, browser, backup, restore, restart persistence, failure modes, resources).
- **Verified after deployment (2026-12-04):** a real Let's Encrypt certificate, a public IP and the build on the VM (`docs/test-reports/2026-12-04-live-*.txt`). **Still not verified:** peak build memory on that VM and IPv6. The per-IP rate limiter sees only the web proxy's address (docs/blockers.md).
- Operator steps: `docs/deployment/vps.md`.
