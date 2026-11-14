# Requirements: TimeMachine (historical replay and simulation)

## Introduction
Point-in-time inspection, stepwise replay and what-if simulation over forked, read-only projections. Architecture: `docs/architecture/02` §2–3, `13` E. Properties P-REPL-1..5.

## Requirements

### R1 Point-in-time
1. WHEN a user selects an event or causal cut, THE system SHALL present projection state equal to the fold over the causal cut (P-REPL-4, AC-TM-1).
2. THE system SHALL also support a linearization-position view and SHALL label which semantic is shown.

### R2 Replay
1. THE replay SHALL step forward and backward through `lin(S)` using projection checkpoints for efficiency, and SHALL be deterministic (P-REPL-1, P-REPL-3).
2. DURING replay and forks, THE system SHALL perform zero ledger writes and zero effect invocations (P-REPL-2).
3. Replay of telemetry SHALL be limited to the retention window and the UI SHALL state the window.

### R3 What-if
1. WHEN a scenario applies overrides (entity failure, link cut, capacity change, alternative approval decision), THE system SHALL run on a fork of projections, label all outputs `SIMULATED`, and not write facts (AC-TM-2).
2. Counterfactual agent runs SHALL be `EXPERIMENTAL`, sandboxed, and record nothing in the ledger beyond `replay.session.recorded`.

### R4 Comparison and evidence
1. THE system SHALL diff two points in time (entities, tasks, approvals, docs by heads) and export the diff as an evidence artifact.
2. Document history SHALL be viewable by `doc.checkpointed` heads and Automerge history.

### R5 Authority-aware views
1. THE replay SHALL show the authority state as of the selected cut and SHALL highlight events later classified SUSPECT.

### R6 Session records
1. Sessions SHALL emit `replay.session.recorded` containing mode, cut and override hash only.
