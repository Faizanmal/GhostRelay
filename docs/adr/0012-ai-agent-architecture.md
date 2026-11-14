# ADR 0012 — AI agent architecture and approval gate

Status: Accepted (2026-11-14). Engine behavior subject to spike S-09.

## Decision
- Agents are principals with their own device identity, propose-only (`propose:*`, `read:*`), never `approve:*`.
- Tools are typed (Zod), risk-tiered T0..T3. Tier is a property of the tool enforced by the kernel pipeline. T2+ require human approvals bound to params hash with `attest`. T3 requires M-of-N and cooling-off.
- Inference runs in a **separate local engine process** (llama.cpp `llama-server` or Ollama), accessed via a typed OpenAI-compatible client over loopback. The `ollama` npm client (0.6.4 at check) is optional. A thin internal HTTP client is preferred to avoid engine lock-in.
- The Model Context Protocol (`@modelcontextprotocol/sdk` 1.32.2) is used for **tool interoperability**: GhostRelay exposes its tools as an MCP server for Kiro and external agents, and MCP-registered external tools are wrapped as T2+ unless explicitly allowlisted. This also supports the Kiro MCP usage story.
- Runs are event-sourced. Outputs are blobs. Replay never re-invokes models.
- No egress from agent runtime. Untrusted content is tagged. Tainted args are surfaced at approval.
- Degradation ladder defined when no model exists. No fabricated outputs.
- Evaluation harness with recorded raw outputs only.

## Alternatives
Cloud LLM APIs (violates local-first; allowed only as an approval-gated optional adapter, `UNIMPLEMENTED`), embedding inference in-process via native bindings (crash/GPU coupling).

## Consequences
Quality depends on user hardware/models. Honest labeling `EXPERIMENTAL` until evaluation evidence exists.

## Validation
P-AUTHZ-4/9, ST-AI-1..6, injection corpus tests.
