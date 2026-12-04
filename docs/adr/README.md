# Architecture Decision Records

Format: Context, Decision, Alternatives considered, Consequences, Validation. Status: Proposed, Accepted, Superseded. Version/API facts record the source and date checked.

| # | Title | Status |
| --- | --- | --- |
| [0001](0001-toolchain-and-language.md) | Toolchain: TypeScript, Node 26, pnpm monorepo | Accepted |
| [0002](0002-source-of-truth-boundaries.md) | Source-of-truth boundaries | Accepted |
| [0003](0003-signed-causal-ledger.md) | Signed per-device hash-chained causal ledger | Accepted |
| [0004](0004-no-distributed-consensus.md) | No distributed consensus in v1 | Accepted |
| [0005](0005-automerge-signed-envelopes.md) | Automerge with signed change envelopes | Accepted |
| [0006](0006-crypto-and-canonical-encoding.md) | Crypto suite and canonical encoding | Accepted |
| [0007](0007-identity-authorization-revocation.md) | Identity, authorization, revocation | Accepted |
| [0008](0008-clock-policy.md) | Hybrid logical clocks and clock-uncertainty policy | Accepted |
| [0009](0009-storage.md) | Storage: SQLite behind a port | Accepted |
| [0010](0010-relaynet-transport-protocol.md) | RelayNet transport abstraction and protocol | Accepted |
| [0011](0011-workflow-semantics.md) | Workflow semantics | Accepted |
| [0012](0012-ai-agent-architecture.md) | AI agent architecture and approval gate | Accepted |
| [0013](0013-digital-twin-telemetry.md) | Digital twin model and telemetry boundary | Accepted |
| [0014](0014-api-and-ui-stack.md) | API and UI stack | Accepted |
| [0015](0015-observability.md) | Observability | Accepted |
| [0016](0016-testing-strategy.md) | Testing and simulation strategy | Accepted |
| [0017](0017-light-node-key-custody.md) | Light-node key custody | Accepted (spike S-03) |
| [0018](0018-data-lifecycle-shredding.md) | Data lifecycle and crypto-shredding | Accepted |
| [0019](0019-hub-tier-and-polyglot-stack.md) | Hub tier and polyglot development stack (Next.js, FastAPI, Postgres/pgvector, Redis, NATS, MQTT, S3) | Accepted. Amends 0001, 0009, 0014 |
| [0022](0022-relaynet-transports-and-sessions.md) | RelayNet transports, SIGMA-style sessions, encrypted bundles, optical QR transfer | Accepted. Refines 0010 |
| [0021](0021-ghost-kernel-browser-runtime.md) | Ghost Kernel browser runtime: IndexedDB/Dexie, Lamport order, no-LWW conflict policy | Accepted. Amends 0003, 0008, 0009 |
| [0020](0020-identity-tenancy-and-device-trust.md) | Identity, tenancy and device trust on the hub (RLS, cookie sessions, Ed25519 devices, offline grants) | Accepted. Amends 0007 |
| [0023](0023-fieldops-daily-operations.md) | FieldOps daily operations on the Ghost Kernel (registry v3/v2, single projector, no-LWW decisions, deferred evidence files) | Accepted |
| [0024](0024-twinforge-3d-twin-and-simulated-telemetry.md) | TwinForge 3D twin, entity schema, deterministic simulated telemetry over MQTT | Accepted. Refines 0013 |
| [0025](0025-flowengine-local-first-workflows.md) | FlowEngine graph schema v1, IR, connector idempotency, durable queues | Accepted. Refines 0011 |
| [0026](0026-trustvault-evidence-and-key-lifecycle.md) | TrustVault evidence verification, Merkle audit checkpoints, encrypted bundles, key lifecycle, alerts | Accepted. Extends 0006, 0007, 0017, 0021. Resolves S-04 |
| [0027](0027-ghostmind-langgraph-agents.md) | GhostMind on LangGraph.js: seven agents, deterministic authorization (agent role), approval breakpoint, gated cloud and local providers | Accepted. Amends 0012 |
| [0028](0028-knowledge-hub.md) | Knowledge Hub: PostgreSQL full-text + pgvector hybrid retrieval, grounded answers, signed offline collections | Accepted. Amends the knowledge-hub spec, refines 0002, 0019, 0020, 0027 |
| [0029](0029-timemachine.md) | TimeMachine: replay, cuts and scenario forks over the ledger | Accepted. Recorded retroactively 2026-12-03 |
| [0030](0030-blackout-labs.md) | Blackout Labs: scoped fault experiments, verified restoration, in-browser lab on real nodes | Accepted. Parts recorded retroactively 2026-12-03 |
| [0031](0031-web-csp-and-auth-rate-limits.md) | Nonce CSP for the web app, per-client rate limits on anonymous auth endpoints | Accepted. Refines 0014, 0020 |
| [0032](0032-single-vps-deployment.md) | Single-VPS deployment: Caddy, Docker Compose, same-origin API, tested backup and restore | Accepted. Refines 0019, 0031 |

Template: copy any ADR and edit.
