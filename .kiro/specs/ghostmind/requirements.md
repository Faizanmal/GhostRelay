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

### R9 Orchestration (added 2026-11-19, ADR 0027)
1. THE system SHALL orchestrate the Sentinel, Archivist, Investigator, Forecaster, Strategist, Coordinator and Guardian agents in a LangGraph graph with typed state, a fixed acyclic topology and a recursion limit.
2. WHEN a run is interrupted (crash, tab close, abort), THE system SHALL resume it from its last checkpoint without re-running completed agents or duplicating ledger records.
3. WHEN any budget (steps, model calls, tokens, tool calls, elapsed time) would be exceeded, THE system SHALL stop the run, record `budget-exhausted` with the reason, and keep the partial results.

### R10 Providers
1. THE system SHALL support OpenAI-compatible endpoints (Ollama, vLLM, hosted) and the Anthropic Messages API, tried in configured order with fallback on unavailability, timeout, HTTP error, malformed bodies and invalid output.
2. IF a provider is a cloud provider AND the signed workspace policy does not allow cloud providers, THEN THE system SHALL NOT send it any data.
3. THE system SHALL NOT write provider API keys to the ledger, logs or checkpoints.

### R11 Grounded structured output
1. THE system SHALL classify every finding as observation, hypothesis (with confidence), recommendation or uncertainty.
2. IF a claim, timeline entry, plan step or proposal cites a record that no tool returned in the run, THEN THE system SHALL reject it and record the rejection.

### R12 Deterministic authorization
1. THE kernel SHALL reject decision, execution, policy and run-request events signed by an agent device, and admissions that combine `agent` with another role.
2. THE tool executor SHALL refuse tools not permitted for the calling agent, unknown tools and arguments outside the schema, regardless of model output.
3. WHEN a proposal is executed, THE system SHALL re-check that it was recorded by an agent device, its parameters match the approved hash, Guardian allowed it, the policy allows its kind and it has not been executed.

### R13 Monitoring
1. THE monitoring interface SHALL show the execution graph, per-node latency, token usage, provider attempts, tool calls (including refusals), findings with their source records, rejected output, proposals, approvals and outcomes.

### R14 Equipment incident workflow
1. WHEN a person requests an investigation of an asset, THE system SHALL produce a cited report, a risk estimate, a recovery plan and action proposals, wait for human decisions, and execute only approved actions through FieldOps on the approver's device.
