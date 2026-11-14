# ADR 0014 — API and UI stack

Status: Accepted (2026-11-14)

## Decision
- API: **Fastify 5.12.8** (MIT) with Zod 4.6.7 schemas as the single source for validation, TypeScript types and OpenAPI generation (type-provider and OpenAPI plugin choice validated at scaffold time, since third-party plugin compatibility with Zod 4 must be confirmed). REST for commands/queries, WebSocket/SSE for live updates.
- OpenAPI 3.1 contract is first-class: `docs/api/openapi.yaml` is the design contract and the generated document must match it (contract test).
- UI: React 19.3.1 + Vite 8.3.8, `@xyflow/react` 12.12.1 for twin and workflow canvases. TanStack Query for server state (version validated at scaffold). Accessible components, keyboard navigation, dark theme with Halloween-leaning visual identity ("ghost" motifs) subject to design spec in `command-center`.
- Light node and Command Center share `packages/*` core through the same module graph. Command Center is served by `ghostd` and operates through the local API (it is not a light node itself unless it holds a human key, see ADR 0017).

## Alternatives
Express (older ergonomics), Hono (good, but Fastify's schema+logging ecosystem fits), tRPC (weaker as a public contract for SDK), Next.js (server-centric).

## Consequences
Plugin ecosystem versions need confirmation when scaffolding. Contract tests guard drift.

## Validation
OpenAPI lint (Spectral, validated at scaffold), contract tests, API fuzz.
