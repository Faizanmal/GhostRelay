# Technology Stack (validated)

Sources: npm registry `latest`, PyPI resolution by `uv`, Docker Hub tag API, GitHub releases API, nodejs.org. Checked **2026-11-14**. "Validated" means version metadata was read or the dependency was installed and exercised. API behavior beyond that still needs the listed spike or test.

Stack amendment: ADR 0019 adds a hub tier (Next.js, FastAPI, Postgres/pgvector, Redis, NATS, Mosquitto, S3, observability) without changing the source-of-truth invariants.

## Runtimes and tooling
| Area | Choice | Version | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | 26.x Active LTS (dev machine 26.5.0). Min 24 | `.node-version` = 26 |
| Package manager | pnpm | 11.18.0 (`packageManager`) | Workspaces + catalog. pnpm 12.18.0 exists. Upgrade is a separate change |
| Monorepo tasks | Turborepo | 2.11.11 | |
| Language | TypeScript | ~6.0.3 (catalog) | typescript-eslint 8.72.2 peer is `<6.1.0`. TS 7.0.2 not used yet |
| Lint | ESLint 9.39 + typescript-eslint 8.72 (strict type-checked) + eslint-config-next 16.4.6 | | ESLint 9 marked deprecated upstream in favor of 10. Upgrade after eslint-config-next supports it |
| Format | Prettier | 3.9.x | Ruff format for Python |
| Unit/property tests | Vitest 5.1, fast-check 4.10 | | |
| E2E | @playwright/test | 1.65.1 | |
| Python | CPython 3.14 (final release; verified 3.14.10) via uv 0.13.9 (changed 2026-11-14 from 3.13: pytest-pglite 0.4.1 requires >=3.14) | | `uv init --package` scaffold. `.python-version` = 3.14, Dockerfile `python:3.14-slim`. **uv ≥ 0.13 required (2026-11-18):** uv 0.8.3 resolves 3.14 to 3.14.0rc1, on which pydantic 2.14 fails at import. `pnpm doctor` checks that the API's interpreter is a final release. Source: `uv self update` from https://github.com/astral-sh/uv/releases/tag/0.13.9, 2026-11-18. The build backend stays `uv_build>=0.8.3,<0.9.0` (unchanged, resolved by uv) |
| Python lint/type | ruff 0.17.5, mypy 2.4 (strict, pydantic plugin) | | |
| Python tests | pytest 9.2, pytest-asyncio 1.5, httpx 0.28 | | |
| Git hooks | pre-commit 4.6 with pre-commit-hooks v6.0.0, gitleaks v8.30.1, ruff-pre-commit v0.17.5 | | |
| CI actions | checkout v7, setup-node v7, pnpm/action-setup v6, setup-uv v10.4.2 (exact tag: setup-uv publishes no floating `v10` tag; the first CI run failed on it, 2026-12-03), upload-artifact v7, gitleaks-action v3 | | Source: GitHub releases API, 2026-12-03 |

## Application libraries
| Area | Choice | Version |
| --- | --- | --- |
| Web framework | Next.js 16.4.6, React 19.3.0, Tailwind 4.3.3 | scaffolded by `create-next-app` |
| Validation (TS) | Zod 4.6.x | |
| Logging (TS) | pino 10.x | |
| API contracts | openapi-typescript 7.13 (generator), openapi-fetch (client) | |
| Hub API | FastAPI 0.162, uvicorn 0.54, pydantic-settings 2.16 | |
| Logging (Py) | structlog 26.1 | |
| DB | SQLAlchemy 2, psycopg 3.3 (binary), Alembic 1.20, pgvector-python 0.5 | |
| Clients | redis-py 8.1, nats-py 2.16, aiomqtt 2.5, boto3 1.44 | |
| Telemetry | OpenTelemetry SDK 1.45, OTLP/HTTP exporter, FastAPI instrumentation 0.66b2 | |
| Identity crypto (Py, ADR 0020) | argon2-cffi >=25.1 (Argon2id), cryptography >=46 (Ed25519, AES-256-GCM), PyJWT[crypto] >=2.10 (OIDC ID tokens), httpx >=0.28 (OIDC discovery/token) | resolved by `uv add` 2026-11-14 |
| Identity crypto (TS) | @noble/curves 2.4.0 (Ed25519 verify, software fallback), @noble/hashes 2.4.0; browsers use WebCrypto Ed25519 with non-extractable keys | `packages/trust` |
| Test database | pytest-pglite 0.4.1 (PGlite = PostgreSQL 17.5 in WebAssembly, via wasmtime) for local runs without Docker; CI uses the PostgreSQL 18 image via `GR_TEST_DATABASE_URL` | dev-only. Windows needs `tcp=True, unix_socket=False, template_cache=False`. PGlite shares one backend across connections, so tests use a single-connection pool with prepared statements disabled |
| S3 test double | moto[s3] >=5.1 | dev-only |
| Kernel browser storage (ADR 0021) | dexie 4.4.7 (Apache-2.0) | npm registry 2026-11-14 |
| Collaborative text | @automerge/automerge 3.5.0 (MIT) | spike S-02 positive 2026-11-14 |
| Kernel crypto | @noble/curves 2.4.0 Ed25519 in strict mode (`zip215: false`) as the default verifier; WebCrypto Ed25519 opt-in (EXPERIMENTAL, C-24) | |
| RelayNet (ADR 0022) | ws 8.23.0 (MIT, edge node server), @noble/ciphers 2.4.0 (XChaCha20-Poly1305), @noble/curves x25519, @noble/hashes hkdf/scrypt, qrcode 1.5.4 (MIT), jsqr 1.4.0 (Apache-2.0) | npm registry 2026-11-14 |
| Kernel tests / bench | fake-indexeddb 6.2.8 (dev, Node IndexedDB), vite 8.3.8 (dev, browser bench bundle), @playwright/test (Chromium bench) | |
| GhostMind (ADR 0027) | @langchain/langgraph 1.7.5 (MIT), @langchain/core 1.4.2 (MIT, peer; brings langsmith 0.13.0, which traces only if LANGSMITH_TRACING is set), @langchain/langgraph-checkpoint 1.2.3 (via LangGraph), dexie 4.4.7, @noble/hashes 2.4.0, Zod (catalog). @langchain/core 1.4.2 is in `minimumReleaseAgeExclude` (newer than the workspace release-age policy at install). Providers are thin HTTP clients: OpenAI-compatible (Ollama, vLLM) and Anthropic `anthropic-version: 2026-10-21` | npm registry and official docs 2026-11-18; installed 2026-11-19 |
| Knowledge Hub (ADR 0028) | Python: pypdf 7.1.1 (BSD-3-Clause, PDF text), defusedxml 0.7.1 (PSF, DOCX XML), hypothesis 6.170.15 (dev, property tests), types-defusedxml (dev). TypeScript: no new third-party packages (@noble/curves 2.4.0, @noble/hashes 2.4.0, dexie 4.4.7, zod, fake-indexeddb 6.2.8 dev). pgvector 0.8.x on the hub (already in the stack) | resolved by `uv add` 2026-11-19 (PyPI) |
| TrustVault evidence and key lifecycle (ADR 0026) | @noble/ciphers 2.4.0 (XChaCha20-Poly1305), @noble/hashes 2.4.0 (SHA-256, scrypt, HKDF), @noble/curves 2.4.0 (Ed25519, X25519), Zod (catalog); vite 8.3.8 dev-only for the CLI bundle. RFC 6962 Merkle tree implemented over @noble SHA-256 (S-04) | already in the stack; installed in `packages/trustvault` 2026-11-18 |
| FieldOps (ADR 0023), TrustVault services | No new third-party dependencies: Zod (catalog), kernel, TrustVault; RelayNet only as a dev dependency for tests. RelayNet added dexie 4.4.7 for the browser blob store | 2026-11-14 |

## Infrastructure images (Docker Hub tags checked 2026-11-14)
| Service | Image |
| --- | --- |
| PostgreSQL 18 + pgvector 0.8.7 | `pgvector/pgvector:0.8.7-pg18-trixie` |
| Redis | `redis:8.8.4-alpine` |
| NATS (JetStream) | `nats:2.15.3-alpine` |
| MQTT | `eclipse-mosquitto:2.1.2-alpine` |
| S3-compatible | `chrislusf/seaweedfs:4.53` (MinIO CE archived upstream, see ADR 0019) |
| OTel Collector | `otel/opentelemetry-collector-contrib:0.165.0` |
| Tracing | `jaegertracing/jaeger:2.23.0` |
| Metrics | `prom/prometheus:v3.16.0` |
| Dashboards | `grafana/grafana:13.2.6` |

## Core packages from Phase 0 (not yet installed)
@noble/ciphers 2.4.0, better-sqlite3 13.1.1, xstate 5.33.4, @xyflow/react 12.12.1, @opentelemetry/api 1.10.0, @modelcontextprotocol/sdk 1.32.2, sqlite-vec 0.1.9 (EXPERIMENTAL). Spikes S-01..S-09 still apply.

## Rules
- Pin exact image tags and lockfiles. Record upgrades here with the date.
- New dependency: check license (OSI-compatible), maintenance, provenance, and whether AGENTS.md rule 4 (no hand-rolled crypto/consensus) applies.
- Scaffold with official CLIs (`pnpm create next-app`, `uv init`, `pnpm init`).
