# 06 — AI Agent Architecture (GhostMind)

## 1. Goals and non-goals

Goals: investigate, summarize, recommend and draft during disruptions, using only local compute by default, with every consequential step human-approved and audited.

Non-goals: autonomous mutation of production state, cloud-dependent reasoning, claims of model accuracy without measured evaluation.

## 2. Agent roles

Implemented roster (ADR 0027, 2026-11-19). It replaces the initial Triage, Investigator, Planner, Scribe, Comms, Sentinel roster (design review C-45). All tools are read-only (T0); every action is a proposal that a person approves (T2).

| Agent | Purpose | Model | Tools |
| --- | --- | --- | --- |
| Sentinel | Anomaly and risk analysis: open alerts, thresholds, z-scores over SIMULATED telemetry | no | assets, alerts, telemetry |
| Archivist | Evidence and knowledge retrieval: records, evidence verification state, signature-checked events | no | assets, incidents, tasks, evidence, events, workflows |
| Investigator | Incident reconstruction: timeline and hypotheses | yes (degrades) | assets, incidents, tasks, alerts, telemetry, events, evidence |
| Forecaster | Risk estimation: heuristic score and time to the critical threshold from the trend | no | assets, alerts, telemetry |
| Strategist | Recovery planning | yes (rule-based fallback) | assets, policies, workflows, tasks, evidence |
| Coordinator | Operational task proposals (closed set of action kinds) | yes (rule-based fallback) | assets, policies, tasks, incidents |
| Guardian | Policy and permission validation of proposals | no | policies |

Triage is covered by Sentinel, Planner by Strategist and Coordinator, Scribe in part by the Investigator timeline. Comms is not implemented.

## 3. Runtime architecture

```mermaid
flowchart TB
  subgraph Mind["@ghostrelay/mind"]
    ORCH["Orchestrator<br/>(supervisor, budget, timeouts)"]
    AG["Agent runtimes<br/>(prompt + tool loop, deterministic wrappers)"]
    TR["Tool registry<br/>(Zod-typed, risk tier, capability)"]
    CTX["Context builder<br/>(provenance-tagged retrieval)"]
    GUARD["Guardrails<br/>(injection filters, output schema validation, egress policy)"]
    PROP["Proposal service"]
  end
  Kernel["Kernel services"]
  EDGE["Edge Runtime<br/>Inference port"]
  KH["Knowledge Hub"]
  TW["TwinForge queries"]
  TM["TimeMachine queries"]
  LED["Ledger events:<br/>agent.run.*, agent.tool.called,<br/>agent.proposal.created"]
  APPR["Approval service<br/>(human principals only)"]
  ORCH --> AG --> CTX
  CTX --> KH
  CTX --> TW
  CTX --> TM
  AG --> EDGE
  AG --> GUARD --> TR
  TR -->|T0 reads| Kernel
  TR -->|T1 drafts| LED
  TR -->|T2/T3| PROP --> APPR
  AG --> LED
```

## 4. Run lifecycle (event-sourced)

```mermaid
stateDiagram-v2
  [*] --> Requested: agent.run.requested (human, schedule or workflow)
  Requested --> Running: agent.run.started (model digest, params, prompt hash)
  Running --> Running: agent.tool.called / agent.tool.returned
  Running --> ProposalPending: agent.proposal.created (T2/T3 action)
  ProposalPending --> Running: approval.granted / denied (agent notified)
  Running --> Completed: agent.run.completed (output blob hash)
  Running --> Failed: agent.run.failed (reason: timeout, budget, model-unavailable, guardrail)
  Running --> Cancelled: agent.run.cancelled (human)
  Completed --> [*]
  Failed --> [*]
  Cancelled --> [*]
```

Replay semantics: LLM output is non-deterministic, so replay **never re-invokes the model**. It reads recorded outputs from blobs referenced by hash. TimeMachine can optionally run a *fresh counterfactual run* in a sandbox fork, labeled `EXPERIMENTAL`, with no ledger writes.

## 5. Tool risk tiers

| Tier | Examples | Gate |
| --- | --- | --- |
| T0 | Query twin, search KB, read events, run TimeMachine query | Capability check only. Logged as `agent.tool.called` with argument hash |
| T1 | Create draft doc, add note, create draft workflow, tag incident | Capability check. Output tagged `ai-generated`. Visible diff in UI. Reversible |
| T2 | Publish workflow, assign task, change twin definition, send message, run effect with external reach | `approval.requested` → human `approval.granted` bound to params hash |
| T3 | Revoke device, change roles, delete or shred data, trigger Blackout Lab on production, anything crossing site boundary with sensitive data | M-of-N human approvals, fresh lease, and cooling-off timer (configurable) |

The tier is a property of the tool, defined at registration and enforced by the kernel's effect pipeline. Prompts cannot change it.

## 6. Prompt-injection and data-exfiltration defenses

1. All retrieved or ingested content (documents, field reports, telemetry labels, emails) is wrapped in provenance-tagged delimiters, and the system prompt states that tagged content is data.
2. The model cannot call arbitrary code. Tools are typed functions with Zod schemas. Unknown tools, extra arguments or schema violations fail closed.
3. Tool arguments derived from untrusted content are flagged `tainted`. Tainted arguments to T2+ tools force the approval UI to display the taint source and raw values.
4. No network egress from agent runtime. Egress effects are separate T2 effects, approval-gated, and allowlisted per org.
5. Output validation: structured outputs validated against schemas. Free text is rendered as text only, never as HTML or executable markup.
6. Budgets: max steps, max tokens, wall-time (monotonic clock). Exceeding any budget fails the run with a recorded reason.
7. Separation of duties: an agent principal can never hold `approve:*`. The authorization engine rejects `approval.granted` events signed by non-human principals (P-AUTHZ-4).

## 7. Degradation ladder (unavailable dependencies)

| Condition | Behavior |
| --- | --- |
| No model installed / inference server down | Agents report `model-unavailable`. Sentinel and rule-based analyzers continue. UI shows `DEGRADED: no inference` |
| Model too slow (latency budget exceeded) | Falls back to smaller configured model, otherwise fails run with partial results |
| Knowledge Hub index rebuilding | Retrieval limited to FTS. Citations still required |
| Twin graph incomplete | Investigator states missing data explicitly. Prompts require "unknown" over guessing |

## 8. Evaluation (no fabricated claims)

- A versioned offline evaluation set lives in `packages/mind/eval/` (scenarios with expected tool-call traces and rubric-based graded checks). The eval runner records model digest, hardware and raw outputs into `docs/test-reports/`.
- Any accuracy or latency number shown in docs or demo must come from a saved run. Until a run exists, the capability is documented as `EXPERIMENTAL` with no numeric claim.

## 9. Model provenance

Each `agent.run.started` event records: model name, digest (sha256 from the Edge model registry), quantization, sampling params, system-prompt hash, tool-registry hash. This enables audit and TimeMachine comparison.
