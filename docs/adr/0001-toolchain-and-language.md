# ADR 0001 — Toolchain: TypeScript, Node 26, pnpm monorepo

Status: Accepted (2026-11-14)

## Context
One language across full nodes (Node), light nodes (browser) and UI lets the domain core (ledger, crypto, Automerge, projectors) be shared and tested once. Automerge, noble crypto, Fastify, Zod, React and fast-check all have first-class TypeScript support.

## Decision
- Language: TypeScript, `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. ESM only.
- Runtime: **Node.js 26 (Active LTS since 2026-10-28)**. Minimum supported: Node 24 (Maintenance LTS) until CI shows incompatibility.
- Package manager and monorepo: **pnpm workspaces** (pnpm 12.18.0 latest at check). Task running via `pnpm -r` and package scripts. No additional monorepo orchestrator in v1.
- TypeScript version: **6.0.x**, not 7.x. Reason: typescript-eslint 8.72.2 declares peer `typescript >=4.8.4 <6.1.0`, so 7.0.2 (latest) cannot be used for linting yet. TS 7 (native) is evaluated for type-check-only in CI as a non-blocking job. Exact 6.0.x patch pinned at scaffold time with `npm view typescript@6.0 version`.
- Test: Vitest 5.1.0 (Node `^22.12 || ^24 || >=26`), fast-check 4.10.2, Playwright 1.65.1.
- Build/UI: Vite 8.3.8 (Node `^20.19 || >=22.12`), React 19.3.1.
- Scaffolding uses official CLIs: `pnpm create vite`, `pnpm init`, `npx playwright init` (or `pnpm create playwright`), `tsc --init` variants, never hand-copied boilerplate.

## Alternatives
- Rust core + TS UI: stronger guarantees and performance but two ecosystems, WASM bridging cost, and a 20-day schedule. Rejected for v1. The `crypto` and `trustvault` packages keep pure interfaces so a Rust port is possible.
- Bun/Deno: less proven for native addon use (better-sqlite3). Rejected.

## Consequences
Single-language velocity, shared tests. JS numeric limits drive payload rules (ADR 0006). Native addon (better-sqlite3) requires prebuilds (spike S-01).

## Validation
Versions checked against the npm registry on 2026-11-14: typescript 7.0.2 (latest), typescript-eslint 8.72.2, vitest 5.1.0, vite 8.3.8, react 19.3.1, fast-check 4.10.2, @playwright/test 1.65.1, pnpm 12.18.0. Node LTS status from nodejs.org release schedule and Heroku changelog (Node 26 Active LTS 2026-10-28; Node 24 Maintenance 2026-10-20).
