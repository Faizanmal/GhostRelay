# Kiro Usage Evidence

Dated, factual notes on how Kiro features shaped the build. Source material for the Kiroween submission write-up. Do not embellish.

## 2026-11-14
- Created `AGENTS.md` and `.kiro/steering/` (product, engineering, security, testing-and-honesty, kiro-workflow) to persist engineering rules and hackathon compliance.
- Verified Kiroween 2026 requirements at https://kiroween.devpost.com/ (new project, public GitHub, OSI license, `.kiro/` committed, demo under 3 minutes).

## 2026-11-14 (Phase 0 specification)
- Wrote the technical specification as 15 Kiro feature specs (`.kiro/specs/*/{requirements,design,tasks}.md`), architecture docs (`docs/architecture/00`-`14`), 18 ADRs, threat model, API contracts, roadmap with gates, and acceptance criteria.
- Used web search and registry fetches to validate versions (see `.kiro/steering/tech.md`). The validation changed decisions: TypeScript pinned to 6.0.x because typescript-eslint 8.72.2 caps its peer at `<6.1.0`, and Automerge 3.5.0 has an `author` field but no change signatures, which led to ADR 0005 (signed envelopes).
- A self-review pass of the drafts found 16 internal contradictions (for example signed checkpoints over a linearization prefix, hub-signed approvals, SUSPECT verdict vs order-independence). All are recorded in `docs/architecture/14-design-review.md` with the document changes that fixed them. This is a concrete example of spec-driven design catching errors before code.
- Not yet used: hooks, custom agents, MCP servers, powers (tasks F-09, F-10, F-15 create them).

## 2026-11-14 (Phase 1 infrastructure)
- The infrastructure request conflicted with the Phase 0 design (Postgres/FastAPI/Next.js vs local-first Node/SQLite). Reading the steering invariants first led to ADR 0019 (hub tier holds only derived/ephemeral data) and design-review entries C-17/C-18 before any code was written.
- Web search during version validation found that MinIO's community edition was archived upstream in 2026, which changed the S3 choice to SeaweedFS.
- Created seven custom agents in `.kiro/agents/` using the IDE 1.0 / CLI V3 configuration format (checked against kiro.dev configuration reference): architecture-reviewer and security-reviewer are read-only through `permissions.rules`. Engineering agents get path- and command-scoped write permissions.
- Created six hooks with the `createHook` tool: typecheck on TS save, ruff on Python save, Compose validation on infra save, gitleaks on config save, `.kiro` gitignore guard, evidence reminder after spec tasks (PostTaskExec).
- Scaffolding used official CLIs: `pnpm create next-app` (Next.js 16.4.6) and `uv init --package` (FastAPI service).
- Verification on the dev machine was limited by hardware (see `docs/blockers.md`). Docker Desktop never became ready, so infrastructure checks are delegated to CI and listed as unverified locally in `docs/development/verification-report.md`.
