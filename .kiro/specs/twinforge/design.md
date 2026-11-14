# Design: TwinForge

## Package
`packages/twinforge`: `schema/` (kind and entity Zod), `projectors/` (entities, edges, state), `ingest/` (validators, adapters), `simulator/` (seeded generators), `rules/` (expression evaluation, windows, hysteresis), `analytics/` (impact, SPOF), `scenario/`.

## State derivation
```mermaid
stateDiagram-v2
  [*] --> unknown
  unknown --> nominal: fresh data, rules clear
  nominal --> degraded: rule raised (warn)
  degraded --> failed: rule raised (crit)
  degraded --> nominal: cleared (after hysteresis)
  failed --> degraded: partially cleared
  nominal --> unknown: stream stale
  degraded --> unknown: stream stale
  failed --> unknown: stream stale
  nominal --> maintenance: twin.state.asserted
  maintenance --> unknown: assertion expired
```
Asserted states override derived until expiry (expiry compared with `T_ref`).

## Rule engine
Expressions use the shared expression package `packages/expr` (owned by the FlowEngine spec, task FE-02, after S-05). Windowed aggregates: min/max/avg/count/rate over `windowMs`. Deterministic `alertKey = sha256(ruleId, entityId, windowStart)`.

## Telemetry storage
`telemetry` table (see `docs/architecture/05`). Retention job (default 7 days raw), digest job emits `twin.reading.summarized` (scaled integers only).

## Impact analysis
Recursive CTE over `p_twin_edges` with cycle guard. Reference BFS in tests.

## Simulator
`Simulator(seed, profile)`: streams (temperature, power, latency, queue depth) with noise and injectable faults, driven by `Clock` port. Outputs flagged `simulated: true` always.

## UI
`@xyflow/react` 12.x in Command Center. Node types per kind. Accessibility: list view alternative to canvas.

## Testing
PBT: rule determinism, hysteresis non-flapping, impact vs reference BFS, alert dedup across nodes (sim). Contract test: all twin endpoints include provenance label. Simulator reproducibility tests.

## Dependencies
needs K-10, K-08. Feeds GM, TM, CC.
