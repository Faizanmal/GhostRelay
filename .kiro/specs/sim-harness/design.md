# Design: Simulation Harness

## Components
```mermaid
flowchart LR
  SC["Scenario DSL / fast-check commands"] --> RUN["Scheduler (single-threaded event loop, virtual time)"]
  RUN --> N1["SimNode 1 (kernel+trustvault+relaynet+temp storage)"]
  RUN --> N2["SimNode 2"]
  RUN --> N3["SimNode n"]
  N1 <--> NET["VirtualNetwork (faults)"]
  N2 <--> NET
  N3 <--> NET
  RUN --> ORA["Oracles + reference models"]
  ORA --> REP["Report / seed regression writer"]
```

## Interfaces
- `VirtualClock implements Clock` with `advance(ms)`, `setOffset(nodeId, ms)`, `setDrift(nodeId, ppm)`.
- `VirtualNetwork implements Transport` with link policies `{dropP, dupP, reorderWindow, delay(dist), corruptP, partitioned}`; all randomness from `Rng`.
- `SimNode` wires the real packages with in-memory/temporary SQLite (real storage for crash tests, memory adapter for speed).
- `Scenario`: sequence of `Op` (`append`, `docEdit`, `revoke`, `partition`, `heal`, `skew`, `crash`, `quiesce`).

## Reference models
Located beside their packages. `sim` imports them. Naive implementations of: authority evaluation over DAG, Kahn linearization with sorting, projection fold from scratch, workflow interpreter.

## Reproducibility
Seeds are 64-bit. A scenario is a JSON document `{seed, nodes, ops[]}` so shrunk counterexamples are replayable.

## Limits
Virtual time means no real latency or throughput claims. Real timing tests belong to the `rig` environment.

## Testing
Self-tests: determinism test (same seed same hash), fault injection unit tests, deliberately broken implementation to ensure oracle catches divergence (mutation test).

## Dependencies
needs F-05. Provides oracles to relaynet, kernel projectors, flowengine, blackout-labs.
