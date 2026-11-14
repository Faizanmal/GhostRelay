# Design: Blackout Labs

## Package
`packages/blackout`: `definition/`, `runner/`, `faults/` (adapters to `FaultInjectingTransport`, `Clock` override, inference-down switch), `assertions/`, `report/`, `scenarios/`.

## Experiment state machine
```mermaid
stateDiagram-v2
  [*] --> Defined: lab.experiment.defined (T2/T3)
  Defined --> Armed: scope check + lab mode + approvals
  Armed --> Running: lab.experiment.started
  Running --> Restoring: duration elapsed / abort / assertion fatal
  Restoring --> Verified: baseline restored
  Restoring --> Failed: baseline not restored (alarm)
  Verified --> Reported: lab.report.published
  Failed --> Reported: lab.report.published (failure noted)
  Reported --> [*]
```

## Fault application
All faults are applied through decorators on ports (transport, clock, inference), never by mutating stored data. Fault state is held in memory, so process restart removes all faults (fail-safe). A watchdog timer (monotonic) enforces `maxDurationMs` even if the UI disconnects.

## Environments
- `sim`: reproducible by seed, full fault catalog.
- `rig` (processes/containers): portable faults via the transport decorator.
- OS-level shaping: `EXPERIMENTAL`, Linux only.

## Assertions
Pluggable checks reading projection state hashes, ledger sets, node status, approval states. Results recorded as data and rendered into reports (Markdown + JSON blob).

## Testing
ST-LAB-1 (non-lab refusal, abort, watchdog, restart-clears-faults), reproducibility tests (same seed → same report hash), baseline restore tests, UI banner Playwright test.

## Dependencies
needs RN-02, SIM-05, TM-02 (for what-if comparison). Feeds demo.
