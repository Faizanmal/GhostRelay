# Testing and Honest Reporting

## Required test levels
Unit, integration, end-to-end, property-based, performance, security. Each major feature spec lists acceptance criteria that map to tests.

- Property-based tests (e.g. fast-check, Hypothesis, proptest) are required for: CRDT/merge convergence, event-log ordering and replay determinism, signature/verification round trips, serialization round trips, and workflow state machines.
- Performance tests record hardware, dataset size, command and raw results.
- Tests that drop, downgrade or truncate data must create and remove their own scratch database or store. They never run against the database configured in `.env` (on 2026-12-03 a migration roundtrip emptied a developer database).
- E2E tests exercise real integrated flows (e.g. offline edit on two nodes, reconnect, converge, audit).

## Honesty rules
- Never invent test results, benchmarks, coverage numbers or screenshots. If a test was not run, say so.
- Save raw command output to `docs/test-reports/<date>-<suite>.txt` and reference it.
- A command exiting 0 is not proof the feature works. Verify behavior against the acceptance criteria.
- Failures that are not fixed are recorded in the phase gate file, not hidden.

## Capability status labels
Use these exact labels in `docs/capability-matrix.md`, API metadata and UI badges:

| Label | Meaning |
| --- | --- |
| `REAL` | Implemented, persistent, tested against real behavior |
| `SIMULATED` | Synthetic data or behavior standing in for a real source (telemetry, devices, outages) |
| `EXPERIMENTAL` | Works in part, not production-hardened, may change |
| `UNIMPLEMENTED` | Planned only |

Simulated telemetry must carry a `simulated: true` marker end to end, and must be visibly labeled in the Command Center.
