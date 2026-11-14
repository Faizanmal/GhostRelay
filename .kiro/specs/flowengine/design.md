# Design: FlowEngine

## Package
`packages/expr` (shared pure evaluator, used by FlowEngine and TwinForge, depends only on `core-types`) and `packages/flowengine`: `definition/` (Zod graph schema, analyzer), `interpreter/` (pure transition function), `projector/`, `executor/` (outbox integration), `actions/` (registry), `designer-model/` (shared with UI).

## Interpreter
Pure function `next(state, input): { state, commands[] }` where commands are *intents* (append event X, schedule effect Y). XState 5.33.4 is used to model instance statecharts if it simplifies verified transitions. Instance persisted only as projection of ledger events (not XState persisted snapshots).

## Execution sequence
See `docs/architecture/08` §3. Intent derivation occurs only on live ingestion.

## Expression language
Decision at S-05 (CEL-subset library vs JSON Logic). Requirements: no side effects, step budget, no unbounded loops, deterministic numeric semantics (integers only in signed data).

## Action registry
Typed `EffectExecutor` implementations. Metadata: `risk`, `idempotent`, `inputSchema`, `outputSchema`. Registry hash recorded in `workflow.instance.started`.

## Designer
`@xyflow/react` canvas. Draft doc `workflow-draft:<id>`. Publishing is a command (T1 or T2 by content). Analyzer errors listed with node focus.

## Failure modes
Executor exceptions map to `workflow.step.failed {retryable}`. Crash recovery from outbox states. Ambiguous non-idempotent → human resolution queue in Command Center.

## Testing
PBT with generated definitions and event streams (P-WF-1,4,5,7,8), crash injection (P-WF-6), concurrency (P-WF-2), replay spy test (P-REPL-2), approval permutations (P-WF-3), sim for takeover and duplicate-risk detection.

## Dependencies
needs K-05, K-07, TV-09. Used by GM (agent node), CC.
