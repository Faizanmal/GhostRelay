# Requirements: GhostMind (multi-agent intelligence)

## Introduction
Local-first multi-agent runtime that investigates, summarizes and proposes. Humans approve consequential actions. Architecture: `docs/architecture/06`, ADR 0012. Properties P-AUTHZ-4/9, P-TAMP-6 (via Edge), threat IDs ST-AI-*.

## Requirements

### R1 Containment
1. THE agent principals SHALL be separate device identities with `propose:*` and `read:*` only and SHALL never be able to produce a VALID `approval.granted` (P-AUTHZ-4).
2. THE agent runtime SHALL have no network egress. Any egress SHALL be a separate T2 effect requiring approval and allowlist.
3. Tool tiers SHALL be fixed at registration and enforced by the kernel effect pipeline, regardless of model output (AC-AI-1).

### R2 Tools
1. Tools SHALL be typed with Zod input/output schemas. Unknown tools, extra arguments or schema violations SHALL fail closed.
2. Arguments derived from untrusted content SHALL be marked `tainted`, and approval requests SHALL display the taint sources and raw values.
3. T0 tools: query twin, search KB, read events, TimeMachine query. T1 tools: create draft doc/note/workflow draft/tag. T2+: any state change with external or authority reach (via proposals).

### R3 Runs
1. EACH run SHALL be event-sourced (`agent.run.*`, `agent.tool.*`, `agent.proposal.created`) recording model digest, parameters, prompt hash and tool-registry hash (AC-AI-4).
2. Runs SHALL enforce budgets (steps, tokens, wall time via monotonic clock) and fail with recorded reasons.
3. Replay SHALL not re-invoke models and SHALL read recorded outputs by hash.

### R4 Context and injection defense
1. THE context builder SHALL wrap all retrieved or ingested content in provenance-tagged delimiters and include citations.
2. THE injection corpus tests SHALL show no unapproved T2+ effect or egress (AC-AI-2, ST-AI-2).
3. Model output used as structured data SHALL be schema-validated. Free text SHALL be rendered as plain text only.

### R5 Degradation
1. IF no model or inference server is available, THEN THE system SHALL mark runs `model-unavailable`, run only rule-based agents (Sentinel), label the UI `DEGRADED: no inference`, and SHALL NOT fabricate output (AC-AI-3).

### R6 Agents (initial)
1. THE system SHALL provide Triage, Investigator, Planner, Scribe, Comms (draft only) and Sentinel agents. Sentinel SHALL work without an LLM.
2. Each agent SHALL have an evaluation scenario set in `packages/mind/eval/` with recorded raw outputs. No accuracy claims SHALL appear without them (AC-AI-7).

### R7 Proposals and approvals
1. WHEN a tool of tier ≥ T2 is requested, THE system SHALL create `agent.proposal.created` and `approval.requested` bound to the params hash.
2. WHEN approval is denied or expires, THE agent SHALL be notified and SHALL not retry the same params without a new request.

### R8 MCP interoperability
1. THE system SHALL expose selected T0/T1 tools as an MCP server (SDK `@modelcontextprotocol/sdk`) for Kiro and external agents, authenticated by device identity, and SHALL wrap external MCP tools as T2+ unless allowlisted by an admin event.
