# Technology Stack (validated)

Source: npm registry `latest` metadata and nodejs.org / vendor pages, checked **2026-11-14**. Re-check before pinning at scaffold time with `npm view <pkg> version`. "Validated" means package metadata (version, engines, license, peers) was read. API behavior still needs the listed spike.

| Area | Choice | Version seen | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | 26.x Active LTS (since 2026-10-28), 24.x Maintenance | Min supported 24 |
| Package manager | pnpm | 12.18.0 | Workspaces |
| Language | TypeScript | **6.0.x pinned** (7.0.2 is latest) | typescript-eslint 8.72.2 peer is `<6.1.0`. TS 7 evaluated for type-check only |
| Test | Vitest | 5.1.0 | Node `^22.12 \|\| ^24 \|\| >=26` |
| Property testing | fast-check | 4.10.2 | |
| E2E | @playwright/test | 1.65.1 | |
| Validation | Zod | 4.6.7 | Single source for types, validation, OpenAPI |
| API server | Fastify | 5.12.8 | Zod-4 plugin compatibility to confirm at scaffold |
| UI | React 19.3.1, Vite 8.3.8 | | |
| Graph canvas | @xyflow/react | 12.12.1 | |
| State machines | xstate | 5.33.4 | |
| CRDT | @automerge/automerge | 3.5.0 | `author` field exists. No built-in change signatures (ADR 0005). Spike S-02 |
| Crypto | @noble/curves 2.4.0, @noble/hashes 2.4.0, @noble/ciphers 2.4.0 | | Audited, ESM, provenance-attested |
| SQLite | better-sqlite3 | 13.1.1 | Node `>=22`. Spike S-01 |
| Vector search | sqlite-vec | 0.1.9 | Pre-1.0 → `EXPERIMENTAL`. Spike S-08 |
| Observability | @opentelemetry/api | 1.10.0 | |
| MCP | @modelcontextprotocol/sdk | 1.32.2 | peer: zod `^3.25 \|\| ^4.0` |
| Inference engines | llama.cpp / Ollama (external) | not pinned | Spike S-09. `ollama` npm 0.6.4 optional |

## Candidates not yet validated (do not use before checking)
`ws`, mDNS library, MQTT client, PDF text extraction, expression engine (CEL vs JSON Logic), Merkle library, dependency-cruiser, Spectral, Mermaid CLI, gitleaks-class secret scanner, CodeQL/Semgrep, TanStack Query, router library, testing-library, secret/keystore bindings.

## Rules
- Pin exact versions in the lockfile. Record any upgrade in an ADR note.
- New dependency: check license (OSI-compatible), maintenance, provenance, size, and whether the crypto/consensus rule (AGENTS.md rule 4) applies.
- Scaffolding uses official CLIs (`pnpm create vite`, `pnpm create playwright`, `pnpm init`).
