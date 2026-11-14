# Design: Platform Foundation

## Overview
Workspace created with `pnpm` and official generators. No bespoke boilerplate.

## Structure
- Root: `package.json` (private), `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js` (typescript-eslint 8.72, TypeScript pinned 6.0.x per ADR 0001), `.prettierrc`, `vitest.workspace.ts`, `.dependency-cruiser.cjs`.
- `packages/core-types`: branded IDs, Zod schemas, error taxonomy, capability labels, **ports**: `Clock`, `Rng`, `Storage`, `Transport`, `Inference`, `EffectExecutor`, `KeyStore` (see `docs/architecture/01` §6).
- `scripts/`: `record-report.ts`, `trace-properties.ts`, `check-capability-matrix.ts`, `submission-check.ts`.
- `.github/workflows/ci.yml`: matrix Linux (Node 24, 26) and Windows (Node 26).

## Tooling decisions (validated 2026-11-14, see `.kiro/steering/tech.md`)
Vitest 5.1.0, fast-check 4.10.2, Playwright 1.65.1, Vite 8.3.8, Zod 4.6.7. Additional tools (dependency-cruiser, Spectral, a Mermaid CLI, a secret scanner, a SAST tool) are **selected during F-07/F-08/F-12 after checking current docs**. Selection recorded in ADR addenda.

## Kiro automation
- Hooks via `createHook` tool (`.kiro/hooks/*.json`).
- Custom agents created via the custom-agent-creator sub-agent. Each agent has a prompt scoped to one review domain and read-only intent.
- MCP: candidates are documentation lookup and filesystem/git helpers. Added only if they reduce measured effort. No credentials in config.

## Error handling
Scripts exit non-zero with actionable messages. They never write passing reports without having run the command.

## Testing
Scripts have unit tests. CI is verified by a deliberate failing commit on a branch (recorded in evidence).

## Dependencies and ordering
First spec. F-01..F-05 sequential. F-06..F-15 parallelizable after F-05.
