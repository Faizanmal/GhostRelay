# Design: TimeMachine

## Package
`packages/timemachine`: `cut/` (causal cut computation), `fork/` (read-only projection fork on a separate in-memory SQLite or overlay), `stepper/`, `scenario/`, `diff/`, `session/`.

## Read-only fork
A fork instantiates projectors against an **in-memory SQLite database** seeded from the nearest checkpoint, with a `Storage` adapter that rejects writes to ledger tables and an executor registry replaced by a tripwire that fails tests if called. Overrides are applied as synthetic events in an overlay (not signed, never persisted to the real ledger, flagged `synthetic`).

## Causal cut vs position
Point-in-time by event uses `closure({e})` (stable under late events). Position-based views use `lin(S)[0..k]` and warn that late events can change them.

## Sequence
```mermaid
sequenceDiagram
  participant U as User
  participant TM as TimeMachine
  participant L as Ledger (read)
  participant F as Fork (in-memory)
  U->>TM: open session (mode, cut)
  TM->>L: compute closure / load checkpoint
  TM->>F: instantiate projectors from checkpoint
  TM->>F: fold events up to cut (no effects)
  U->>TM: add override (what-if)
  TM->>F: apply synthetic events, run rules and analytics
  F-->>U: results labeled SIMULATED
  TM->>L: append replay.session.recorded (metadata only)
```

## Performance
Fork cost bounded by checkpoint density. Targets recorded after baselines (Phase 1/2), not asserted now.

## Testing
PBT for P-REPL-1..5 incl. randomized causal cuts and checkpoint positions. Tripwire tests for zero writes/effects. Scenario determinism tests (same overrides, same result hash).

## Dependencies
needs K-05, TF-06 (for twin scenarios). Feeds BL, GM tools, CC.
