# ADR 0019 — Hub tier and polyglot development stack

Status: Accepted (2026-11-14). Amends ADR 0001, 0009, 0014 and parts of 0010 and 0013. Does **not** change ADR 0002, 0003, 0004, 0005 or any invariant in `docs/architecture/00-overview.md` §1.

## Context
The infrastructure request for Phase 1 asks for Next.js, FastAPI (uv), PostgreSQL with pgvector, Redis, NATS JetStream, Mosquitto MQTT, S3-compatible storage and an observability stack, orchestrated with pnpm workspaces, Turborepo and Docker Compose. The Phase 0 design assumed Node-only components with SQLite on every node and a Vite UI. These are not contradictory if the new services are positioned correctly, but that positioning must be explicit so a second source of truth does not appear (INV-1, INV-3, INV-4).

## Decision
1. **The node-local ledger remains the only source of truth** for facts, decisions, approvals and authority (INV-1). Nodes remain local-first and keep working with none of these services present (INV-5, P-SYS-1). SQLite stays the node store (ADR 0009).
2. The new services form an optional **hub tier** and the development environment. Everything stored there is **derived** (INV-3) or **ephemeral**:

| Service | Role in the hub tier | Authority status |
| --- | --- | --- |
| PostgreSQL 18 + pgvector | Derived mirror of ledger headers for fleet-wide queries, analytics read models, Knowledge Hub chunks and embeddings (replaces the experimental `sqlite-vec` path on hubs) | Derived. Rebuildable from ledger + docs + blobs |
| Redis | Cache, rate limiting, presence/ephemeral gossip, short-lived session state | Ephemeral. No facts |
| NATS JetStream | Hub-side fan-out and ingest bus for events and telemetry between hub components | Transport. Ledger events are verified before use. Streams are replayable but are not authoritative |
| Mosquitto (MQTT) | Telemetry ingress from sensors/gateways (labeled `SIMULATED` where applicable) | Telemetry store, not ledger (ADR 0013) |
| S3-compatible storage | Hub-side blob store for content-addressed blobs (same SHA-256 addressing as node blobs) | Content-addressed, integrity by hash |
| OpenTelemetry Collector, Prometheus, Grafana, Jaeger | Observability (ADR 0015) | Operational data, not facts |

3. **Next.js (`apps/web`) replaces the Vite app as the Command Center host** (amends ADR 0014). The UI is still a client of the local/hub API and never signs on behalf of a human (ADR 0017). The FieldOps light node remains a separate client-side bundle (static assets) and is not required to run on Next.js. If Next.js server features conflict with offline PWA needs, the PWA is built as a separate static app.
4. **FastAPI (`services/api`) is the hub-side API for derived data and AI-adjacent workloads** (Knowledge Hub indexing and retrieval, embeddings orchestration, analytics, hub observability). It talks to the Edge Runtime inference engines over loopback (ADR 0012) and never holds signing keys. It does **not** implement the ledger, authority evaluation or CRDT logic. Those stay in the TypeScript packages (TrustVault, kernel). Any ledger data it receives is verified by calling the shared verification library or is treated as untrusted and unverified-labeled.
5. **Shared contracts:** the FastAPI OpenAPI document is the source of truth for hub API types. `packages/contracts` generates TypeScript types from it and CI fails on drift. Domain concepts shared across languages (capability labels, health shapes, error taxonomy) are defined once in `packages/domain` (Zod) and mirrored in the API's Pydantic models with contract tests.
6. **S3 server choice:** MinIO is not used. Its community repository was archived in April 2026 and prebuilt images stopped being published (several sources, checked 2026-11-14). SeaweedFS (Apache-2.0) is used for the local S3-compatible service. The application talks only the S3 API so the server is replaceable.
7. **Language policy:** TypeScript for ledger, identity, sync, kernel and UI. Python for hub-side AI/analytics services. Cross-language contracts only through OpenAPI, JSON Schema and NATS/MQTT message schemas.

## Alternatives
- Rewrite the design around Postgres as the source of truth: violates local-first and INV-1. Rejected.
- Put the hub API in Node (Fastify) only: viable and simpler, but the request and the Python AI ecosystem favor FastAPI for embeddings and retrieval workloads. Both can coexist behind OpenAPI.
- Keep MinIO via a community fork image: unsupported supply chain. Rejected.

## Consequences
- Two toolchains (pnpm/uv). Turborepo orchestrates both through thin `package.json` wrappers in `services/api`.
- A new risk surface: hub services must not become hidden sources of truth. Controls: "derived" markings in schema comments, a rebuild-from-ledger test per hub table (added with the first projection), and the authority table in `00-overview.md` updated with the hub tier.
- Schedule risk increases because more infrastructure exists to maintain. Compose profiles keep each service optional.
- Roadmap impact: Phase 1 now includes this infrastructure foundation. Phase 1 gate criteria G1-1 and G1-2 in `docs/roadmap.md` are satisfied for this stack by the checks in `docs/development/setup.md`. Ledger and TrustVault tasks are unchanged.

## Validation
Versions and image tags checked on 2026-11-14 are recorded in `.kiro/steering/tech.md`. Behavior is verified by `pnpm verify` and the CI workflow. Anything not verified is listed in `docs/development/verification-report.md`.
