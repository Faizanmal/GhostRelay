# GhostRelay — Autonomous Resilience OS

A local-first distributed operational intelligence platform that keeps organizations operating, collaborating, automating, investigating and recovering during internet outages and infrastructure failures.

Built for Kiroween 2026, Frankenstein category, using Kiro.

## Status

Phase 1 infrastructure plus the identity, tenancy and device-trust foundation (ADR 0020): accounts and sessions, workspaces with onboarding, invitations, role-based and resource-scoped permissions, browser device enrollment with Ed25519 keys, signed offline authorization grants with revocation lists, and a signed audit history. Tenant isolation uses PostgreSQL row-level security. Offline and partition behavior is documented in [`docs/security/offline-authorization.md`](docs/security/offline-authorization.md). The Ghost Kernel browser runtime (`packages/kernel`, ADR 0021) is a signed, causally ordered event ledger on IndexedDB (Dexie). It provides causal authorization, projections for workspaces, assets, tasks, inspections and incidents without last-write-wins for safety decisions, and Automerge for collaborative notes. RelayNet (`packages/relaynet`, ADR 0022) syncs it between replicas over a LAN edge node or cloud relay (WebSocket), direct WebRTC with manual pairing, single or animated QR codes, and encrypted bundle files. Evidence files follow their records over any live link, verified by SHA-256. FieldOps (`packages/fieldops`, ADR 0023) is the daily operations app on top: assets with equipment passports and QR labels, work orders with assignment, priorities and approvals (separation of duties), tasks, inspections with versioned dynamic checklists and recurring schedules, incidents, shift handovers, evidence photos, comments, teams and a calendar. All of it works offline after a device is admitted, and concurrent decisions show as conflicts instead of being overwritten. TrustVault services (`packages/trustvault`) re-verify every record's history and export signed evidence packs. The offline field node at `/field` in the Command Center runs all of this in the browser with a sync dashboard. Other product modules are not implemented yet. See [`docs/capability-matrix.md`](docs/capability-matrix.md) for the honest per-module status and [`docs/development/verification-report.md`](docs/development/verification-report.md) for what has and has not been verified.

## Quick start

```bash
pnpm bootstrap      # checks tools, creates .env with random secrets, installs JS + Python deps, git hooks
pnpm infra:up       # Docker Compose: Postgres+pgvector, Redis, NATS JetStream, Mosquitto, SeaweedFS (S3)
pnpm db:migrate     # Alembic migrations
pnpm infra:init     # S3 bucket and NATS stream
pnpm dev            # web http://127.0.0.1:3000, API http://127.0.0.1:8000
pnpm verify         # full verification, writes a raw report to docs/test-reports/
```

Requirements: Node 24+ (26 recommended), pnpm 11, uv, Docker (for infrastructure). Full guide: [`docs/development/setup.md`](docs/development/setup.md).

## Layout

`apps/web` (Next.js Command Center) · `services/api` (FastAPI hub API) · `packages/domain`, `packages/contracts`, `packages/config`, `packages/trust` (offline grant verification shared by browsers and nodes), `packages/kernel` (Ghost Kernel local-first runtime), `packages/relaynet` (sync transports), `packages/trustvault` (verification services), `packages/fieldops` (daily operations) · `infra/` (Compose profiles) · `docs/` (architecture, ADRs, threat model, API, roadmap) · `.kiro/` (steering, specs, agents, hooks).

## Modules

Ghost Kernel, RelayNet, GhostMind, TwinForge, FlowEngine, TrustVault, TimeMachine, Blackout Labs, Command Center, Knowledge Hub, FieldOps, Edge Runtime, Ghost SDK. Details in [`.kiro/steering/product.md`](.kiro/steering/product.md) and [`docs/architecture/`](docs/architecture/README.md).

## Engineering

Rules for contributors and AI agents are in [`AGENTS.md`](AGENTS.md). Steering context is in [`.kiro/steering/`](.kiro/steering/).

## License

MIT. See [`LICENSE`](LICENSE).
