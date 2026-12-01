# ADR 0027 — GhostMind: LangGraph.js agents, deterministic authorization, gated providers

Status: Accepted (2026-11-19). Amends ADR 0012 (cloud providers become an approval-gated option) and docs/architecture/06 §2 (agent roster). Contradictions C-44..C-49 in the design review.

## Context

GhostMind must investigate equipment incidents and propose recovery work during outages, using LangGraph, with seven named agents, configurable cloud and local (Ollama, vLLM) models, and human approval. The facts it reads (assets, incidents, tasks, twin telemetry and alerts, workflows, evidence) live in the TypeScript kernel on the field node (browser IndexedDB) or an edge node, not in the hub.

## Decision

1. **Runtime: LangGraph.js (`@langchain/langgraph` 1.7.5) in `packages/mind`, hosted next to the kernel.** The Python LangGraph would sit in the hub, away from the local ledger and unavailable offline. The browser host is the composition root (`apps/web/src/lib/mind`); it adapts FieldOps, TwinForge, FlowEngine and the evidence store to a read-only `DataPort`, so `packages/mind` imports only the kernel (module rule 9).
2. **Agents.** Deterministic: Sentinel (thresholds, z-scores, open alerts), Archivist (records, evidence, verified events), Forecaster (heuristic score from alert severity, threshold proximity and least-squares trend; stated as not a calibrated probability), Guardian (policy and permission validation of proposals). Model-assisted with a bounded tool loop (≤ 2 tool rounds, ≤ 4 calls each): Investigator (timeline, hypotheses), Strategist (recovery plan), Coordinator (action proposals). Without a usable model, Strategist and Coordinator fall back to labeled rule-based output and the Investigator records that it did not run.
3. **Graph.** A fixed acyclic pipeline `sentinel → archivist → investigator → forecaster → strategist → coordinator → guardian → report → approval → finish`, recursion limit 14. Typed state (`Annotation.Root`) with append reducers for findings, rejections and traces. A node that hits the budget or fails stops the run; later agent nodes become no-ops; `report` and `finish` always record.
4. **Human approval gate:** a static breakpoint (`interruptBefore: ["approval"]`). The orchestrator continues past it only when every Guardian-allowed proposal has an effective human decision in the ledger (deny-overrides, bound to the parameter hash). *Found in the browser journey:* dynamic `interrupt()` reads its graph context from `AsyncLocalStorage`, which browsers lack, and failed with "Called interrupt() outside the context of a graph" (`docs/test-reports/2026-11-19-ghostmind-e2e.txt`, run 1). The breakpoint needs no context propagation.
5. **Deterministic authorization outside the model.**
   - Kernel role `agent` (exclusive at admission). No built-in event lists it; GhostMind events list it only for run records and proposals. `mind.proposal.decided` and `mind.proposal.executed` allow owner, admin, operator only; `mind.policy.set` owner, admin only; `mind.run.requested` people only. An agent cannot approve, change policy, request its own runs, admit devices or write operational records, on any replica.
   - Tool permissions are a static table per agent; all tools are read-only (T0). Unknown tools, forbidden tools and extra arguments fail closed and are recorded.
   - Action kinds are a closed Zod union (`create_work_order`, `create_task`, `add_incident_note`, `declare_incident`); the policy narrows them further. Guardian denies out-of-policy kinds, targets not retrieved in the run, uncited proposals and instruction-like text.
   - Execution is code on the approver's device that re-checks the proposal (agent-signed, hash matches, Guardian allowed, approved, policy still allows) and uses ids derived from the proposal id (idempotent).
6. **Grounding.** Findings are `observation`, `hypothesis` (with confidence), `recommendation`, `uncertainty`. Every reference must name a record a tool returned in this run; models cannot add records. Unknown references, uncited non-uncertainty claims and hypotheses without confidence are rejected and kept in the report as rejections.
7. **Untrusted content.** Every record is a provenance-tagged data block; delimiter look-alikes and control characters are neutralized; heuristics flag instruction-like text for humans and taint proposals. No security decision depends on the heuristics.
8. **Providers.** Thin HTTP clients, not LangChain chat-model classes (ADR 0012: explicit egress, limits and token accounting): OpenAI-compatible `POST /chat/completions` (Ollama, vLLM, hosted APIs) and Anthropic `POST /v1/messages` (`anthropic-version: 2026-10-21`, `Authorization: Bearer`, per the official docs read 2026-11-18). Locality rules: `local` loopback only, `edge` loopback or private network, `cloud` HTTPS. Ordered fallback on unavailable, timeout, HTTP error, malformed body or invalid output (one repair attempt per provider). **Cloud providers are off by default and usable only after an owner or admin enables them in the signed `mind.policy.set`**; that signed event is the recorded human approval for sending run context off the node (AGENTS.md rule 14). Keys are device settings, never in the ledger, logs or checkpoints.
9. **Budgets.** Steps, model calls, tokens, tool calls and elapsed time (monotonic clock accumulated per node, so it survives resume). Charges happen before each call; usage can exceed a token limit only by the one call that crossed it.
10. **Checkpoints.** `DurableSaver` subclasses LangGraph's `MemorySaver` and writes each thread through to a `CheckpointStore` (memory, IndexedDB via Dexie 4.4.7). Interrupted runs continue from the last completed node; completed nodes are not re-run; reports, proposals and finish are idempotent.
11. **Audit.** `mind.run.started` (prompt hash, tool-registry hash, graph version, providers, budget, policy event), `mind.step.recorded` per node (latency, model calls, tokens, provider attempts, tool calls with argument hashes), `mind.run.reported` (findings, rejections, sources, timeline, plan, risk, usage; shrunk to ≤ 60 KB with a `truncated` flag), proposals, decisions, executions, `mind.run.finished`.

## Alternatives

- Python LangGraph in the hub: away from the local ledger, needs the hub online, and duplicates authorization.
- `@langchain/openai` / `@langchain/anthropic` / `@langchain/ollama` chat models: more dependencies and implicit retries; we need explicit locality checks, size caps and per-call budget charging.
- Letting the model call tools natively (function calling): not supported uniformly by local models; the JSON envelope works with any instruction-following model and is validated the same way.
- One agent identity per agent: seven keys per host without a security gain, since tool permissions are enforced in-process and the ledger role is the same.

## Versions (npm registry, 2026-11-18)

`@langchain/langgraph` 1.7.5 (MIT, npm provenance attestation), `@langchain/core` 1.4.2 (MIT, provenance; peer of LangGraph; brings `langsmith` 0.13.0 transitively), `@langchain/langgraph-checkpoint` 1.2.3 (MIT, via LangGraph), `dexie` 4.4.7, `@noble/hashes` 2.4.0, Zod (catalog). `@langchain/core@1.4.2` was newer than the workspace's minimum release age; pnpm added it to `minimumReleaseAgeExclude` (recorded in `.kiro/steering/tech.md`). Sources: https://registry.npmjs.org/@langchain/langgraph/latest, https://registry.npmjs.org/@langchain/core/latest, https://docs.ollama.com/api/openai-compatibility, https://docs.vllm.ai/en/latest/cli/serve.html, https://platform.claude.com/docs/en/api/messages.

## Consequences

- Quality depends on the configured model. No real model was run in this change; all tests use scripted test doubles, so there is no accuracy claim (06 §8).
- `langsmith` would send traces if `LANGSMITH_TRACING` is set in a Node host's environment; hosts must not set it (L-GM-6).
- Statement prose is not fact-checked, only its references (L-GM-1).
