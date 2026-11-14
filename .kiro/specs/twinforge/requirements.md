# Requirements: TwinForge (digital twins)

## Introduction
Interactive digital twins: typed entity graph, telemetry ingest, rules, derived state, impact analysis, scenarios. Architecture: `docs/architecture/07`, ADR 0013. Events: `twin.*`.

## Requirements

### R1 Definition
1. WHEN an authorized user defines kinds, entities, relationships or rules, THE system SHALL append the corresponding signed events and validate against kind schemas.
2. Twin definition conflicts SHALL resolve per property by linearization and be visible in entity history.
3. Retiring an entity referenced by edges SHALL produce a warning and hide dangling edges while retaining them.

### R2 Telemetry
1. THE ingest SHALL validate readings by schema, require a `simulated` flag on every reading, bound batch sizes, and store readings in the local telemetry table.
2. THE built-in simulator SHALL generate seeded, reproducible streams and fault injections and SHALL be labeled `SIMULATED` in every API response and UI element (AC-TW-3, P-SYS-4).
3. Real adapters (HTTP push, file tail, MQTT) SHALL be labeled `EXPERIMENTAL` until verified against real devices.

### R3 State and rules
1. THE system SHALL derive entity operational state from rules and telemetry staleness: stale streams yield `unknown`, never a guessed state.
2. Rules SHALL support windows and hysteresis and SHALL not flap on boundary signals (AC-TW-4).
3. WHEN a rule transitions, THE system SHALL append `twin.alert.raised|cleared` and `twin.state.changed` with deterministic `alertKey` deduplication across nodes.
4. Human assertions of state SHALL require T2 capability, a reason and expiry.

### R4 Graph analytics
1. THE system SHALL compute downstream impact over `depends_on` edges with explanatory paths, and SPOF detection, matching a reference implementation on generated graphs (AC-TW-2).

### R5 Scenarios
1. WHEN a scenario runs, THE system SHALL operate on a forked projection (read-only) and SHALL label results `SIMULATED` and never append facts except an optional `twin.scenario.saved` record.

### R6 UI
1. THE canvas SHALL render the graph, state colors, badges (`SIMULATED`, `STALE`), live updates and keyboard-accessible node inspection.
2. Layout edits SHALL be stored in an Automerge document and merge concurrently.
