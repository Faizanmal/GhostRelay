# GhostMind API (implemented, ADR 0027)

Package `@ghostrelay/mind` (browser-safe) and `@ghostrelay/mind/dexie` (IndexedDB checkpoint store). Events: `docs/api/events-catalog.md` § GhostMind v1.

## Agent side (runs on an agent device: own key, role `agent` only)

```ts
const mind = new GhostMind({
  kernel,            // kernel opened with the agent signer and actor
  deviceId, actor,
  port,              // DataPort (read-only), see below
  providers: () => [createProvider(config, fetch), ...],   // tried in order
  checkpoints,       // CheckpointStore: MemoryCheckpointStore | DexieCheckpointStore
});
mind.ready();        // { ok, reason }: must hold exactly the agent role
await mind.process(); // start requested runs, resume interrupted ones, continue after decisions
mind.interrupt(runId); // abort the in-flight invocation (it resumes later from its checkpoint)
```

## Human side (a person's device and key)

| Function | Purpose |
| --- | --- |
| `requestRun(kernel, {question, assetId, incidentId, budget?})` | Append `mind.run.requested`; returns the run id |
| `setPolicy(kernel, policy, note)` | Owners and admins: providers allowed (cloud, edge), allowed actions, max budget, distinct approver |
| `decide(kernel, actor, {proposalId, decision, note})` | Approve or reject; approval refuses Guardian-denied, non-agent or hash-mismatched proposals |
| `executeApproved(kernel, proposalId, executor)` | Re-check and execute through an idempotent `ActionExecutor`; records `mind.proposal.executed` |
| `foldRuns(kernel)`, `effectiveDecision(...)`, `currentPolicy(kernel)` | Read model for monitoring |

## Data port

`DataPort` methods: `assets`, `incidents`, `tasks`, `alerts`, `telemetry` (milli-units, thresholds), `workflows`, `evidence` (TrustVault verification state), `events` (signature re-verified), `telemetryNow`. `kernelDataPort(kernel, extra)` covers the kernel's built-in read models and events; the browser host adds TwinForge, FlowEngine, FieldOps work orders and evidence (`apps/web/src/lib/mind/runtime.ts`).

## Tools (all read-only)

`query_assets`, `query_incidents`, `query_tasks`, `query_alerts`, `query_telemetry`, `query_workflows`, `query_policies`, `query_evidence`, `query_events`. Per-agent permissions: `AGENT_TOOLS`. Argument schemas: `TOOL_ARGS` (strict).

## Providers

`ProviderConfig`: `id`, `label`, `kind` (`local` loopback / `edge` private network / `cloud` HTTPS), `api` (`openai` for Ollama, vLLM and OpenAI-compatible services; `anthropic`), `baseUrl`, `model`, `apiKey?` (device secret), `timeoutMs`, `maxOutputTokens`, `jsonMode`. Cloud providers run only when the signed policy allows them.

Local servers must allow the web origin: Ollama `OLLAMA_ORIGINS`, vLLM `--allowed-origins`.

## Web

`/mind/[ws]`: enable the agent (owners and admins), configure providers and policy, start an investigation, watch the execution graph, steps (latency, tokens, provider attempts, tool calls), findings by kind with clickable source records, rejected output, timeline, risk, plan, and approve or reject proposals.
