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
