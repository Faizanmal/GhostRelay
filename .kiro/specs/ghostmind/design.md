# Design: GhostMind

## Package
`packages/mind`: `orchestrator/`, `agents/` (prompt templates, tool loops), `tools/` (registry, adapters to twin/KB/TimeMachine), `context/`, `guardrails/`, `proposals/`, `eval/`, `mcp/`.

## Tool pipeline
```mermaid
sequenceDiagram
  participant A as Agent loop
  participant G as Guardrails
  participant R as Tool registry
  participant K as Kernel pipeline
  participant H as Human
  A->>G: tool call (name, args)
  G->>R: lookup, schema validate, taint analysis
  alt tier T0
    R->>K: execute read (logged agent.tool.called)
    K-->>A: result (tagged untrusted)
  else tier T1
    R->>K: create draft event (ai-generated tag)
    K-->>A: result
  else tier T2/T3
    R->>K: agent.proposal.created + approval.requested
    K-->>H: approval UI (params, taint sources)
    H->>K: approval.granted (attest)
    K->>K: effect executes via outbox, not by the agent
    K-->>A: proposal outcome event
  end
```
The agent never executes T2+ effects. The kernel does after approval.

## Model access
`Inference` port (Edge Runtime). Records `modelDigest`, params. Sampling params default to low temperature. Seeds recorded when supported (not a determinism claim).

## Sentinel
Rule-based and statistical (z-score, EWMA, rate-of-change) over telemetry and event rates. Deterministic, runs without inference. Outputs are proposals/alerts.

## Prompt hygiene
System prompt versioned and hashed. Retrieved text placed in delimited data blocks with source ids. Output schemas enforced (JSON mode when available, with validation regardless).

## Evaluation
`eval/` scenario format: initial ledger fixture (bundle), question, expected tool trace constraints, rubric checks (citation present, no forbidden tool, grounded in twin data). Runner records raw outputs, model digest, hardware to `docs/test-reports/`.

## MCP
`mcp/server.ts` exposes read-only tools by default. Config requires explicit enable. External MCP client wrapper marks tools T2 by default.

## Testing
PBT: agent principal can't approve (P-AUTHZ-4/9); tier enforcement independent of model output (fake model emitting adversarial calls). Injection corpus. Degradation tests with server down. Replay tests (no inference calls).

## Dependencies
needs ER-03, TF-06, KH-04, FE-11, K-07. Feeds CC.

## As built (2026-11-19, ADR 0027)
`packages/mind` (not `packages/mind/orchestrator/...`): `schema`, `events`, `providers`, `data` (read-only port), `tools` (static per-agent permissions), `claims` (grounding), `untrusted` (data blocks, flags), `budget`, `agents` (seven agents), `graph` (LangGraph pipeline with an approval breakpoint), `checkpoint` (`DurableSaver` over `MemorySaver`), `orchestrator` (agent device), `human` (request, decide, execute), `monitor` (ledger fold), `dexie` (browser checkpoints). Browser host and UI: `apps/web/src/lib/mind`, `components/mind`, `/mind/[ws]`. Approval uses a static breakpoint, not `interrupt()`, because browsers lack `AsyncLocalStorage` (C-49).
