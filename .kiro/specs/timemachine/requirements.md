# Requirements: TimeMachine (operational reconstruction and scenario analysis)

## Introduction
Point-in-time inspection, event playback, causal analysis, snapshot management, incident investigation and what-if simulation, all over forked, read-only projections of the signed ledger. Architecture: `docs/architecture/02` §2–3, `13` E. Properties P-REPL-1..5 plus the TimeMachine properties P-TM-1..8 defined in the design. Decision record: ADR 0029.

Terms used consistently:
- **Occurrence time**: when the author claims the thing happened (a payload field such as `at`, else the header wall clock). A claim.
- **Observation time**: `header.wall`, the authoring device's advisory clock when it recorded the event. A claim.
- **Causal order**: Lamport timestamp, vector clock and linearization position. The only ordering the system trusts.
- **Receipt time**: when this node first held the event (sync). Measured locally by a receipt log, never signed.
- **Cut**: the set of ledger events a view includes. Kinds: `causal` (closure of events), `position` (prefix of the linearization), `occurred` (events whose occurrence time is at or before T), `received` (events this node held at time R).
- **Fork**: an in-memory projection seeded from a cut, plus synthetic events. Never persisted to the ledger.

## Requirements

### R1 Historical state reconstruction
1. WHEN a user selects a cut, THE system SHALL present the projection state equal to the fold of the projectors over that cut's events in linearization order (P-REPL-4, AC-TM-1).
2. THE system SHALL label which cut semantic is shown and, for non-causal cuts, SHALL state that late events can change the result.
3. THE reconstruction SHALL use only VALID events by default and SHALL offer an "as believed then" mode that includes events later classified SUSPECT.
4. THE system SHALL show the authority state (members and roles) as of the cut and SHALL highlight events later classified SUSPECT (R5 of the original spec).

### R2 Four time axes
1. THE system SHALL keep occurrence, observation, causal and receipt time as separate fields of every timeline entry and SHALL never derive one from another silently.
2. THE system SHALL flag, per event: occurrence/observation skew above a threshold, late arrival (receipt − observation above a threshold), and causal inversion (an event claims to have occurred before one of its causal ancestors).
3. WHEN receipt time is unknown for an event (it arrived before the receipt log started), THE system SHALL show it as unknown and SHALL exclude it from `received` cuts instead of guessing.

### R3 Playback
1. THE playback SHALL step forward and backward, seek, and play at selectable speeds over a chosen axis (causal, occurrence, observation, receipt), deterministically (P-REPL-1, P-TM-4).
2. THE stepper SHALL use checkpoints so a step costs at most one checkpoint interval of folding, and SHALL produce the same state hash as a fold from empty (P-REPL-3).
3. DURING playback, forks and comparisons, THE system SHALL perform zero ledger writes and zero effect invocations (P-REPL-2).

### R4 Checkpoints
1. THE system SHALL build checkpoints at a configurable event interval, keyed by the digest of the folded event-id prefix and the projector signature, so any cut whose prefix matches can start from them.
2. A checkpoint whose digest, integrity hash or projector signature does not match SHALL be ignored and SHALL never change a result (P-TM-2).
3. Checkpoints SHALL be derived data, rebuildable from the ledger, and persisted locally.

### R5 Causal dependency visualization
1. THE system SHALL show the causal DAG of a cut (prev and dependency edges), the ancestors and descendants of a selected event, and the events concurrent with it.
2. THE system SHALL report concurrent events on the same aggregate as potential conflicts, linked to the conflict policy of the projector where one exists.
3. The layout SHALL be deterministic for the same input.

### R6 Historical digital twin states
1. THE system SHALL reconstruct the twin (entities, relationships, alerts, operational states, impact of failures) at any cut through the TwinForge projector and derivation published interfaces, wired in the composition root.
2. Telemetry shown beside a historical twin SHALL be labeled SIMULATED and SHALL state the local retention window.

### R7 Before-and-after comparison
1. THE system SHALL diff two cuts: rows added, removed and changed per store with field-level deltas, and the events present in one cut but not the other.
2. THE system SHALL export the diff as an evidence artifact with a canonical digest, both cut descriptors, both state hashes and the event ids, ready for TrustVault sealing.

### R8 Snapshot management
1. THE user SHALL be able to create, name, list, verify and delete snapshots. A snapshot records the cut, the state hash, the projector signature and a note.
2. WHEN a snapshot is opened, THE system SHALL recompute its state hash and SHALL report a mismatch (changed projector, late events for position cuts) instead of showing stale data.
3. Snapshots are local derived data, not ledger facts.

### R9 Incident investigation workspaces
1. THE user SHALL be able to open an investigation workspace that collects a title, the incident or asset in scope, pinned events, snapshots, scenarios, notes and assistant findings.
2. Workspaces SHALL persist locally across reloads and SHALL be exportable as one canonical JSON document.
3. WHEN a workspace is opened or closed as a session, THE system SHALL emit `replay.session.recorded` containing mode, cut and override hash only (R6 of the original spec).

### R10 Isolated scenario branching
1. WHEN a scenario applies overrides (entity failure, link cut, link added, capacity change, alternative approval decision, restoration), THE system SHALL run them as synthetic events on a fork, label every output SIMULATED, and write no fact (AC-TM-2).
2. Synthetic events SHALL pass the same payload schema validation as real events. Authorization is assumed, not checked, and every result SHALL say so.
3. THE outcome SHALL be deterministic: the same base cut and the same overrides give the same result hash (P-TM-5).
4. THE base state, the live kernel and other scenarios SHALL be unchanged by running a scenario (P-TM-6).
5. Concurrent forks SHALL not share mutable state.

### R11 Simulated recovery alternatives
1. THE system SHALL generate candidate recovery alternatives for the failed or degraded entities of a cut (restore, switch to a backup, isolate, do nothing) and evaluate each deterministically against the same base.
2. THE system SHALL compare alternatives by explicit metrics (entities down, critical entities down, impacted by a single remaining failure) and SHALL show the rule that ranks them. The ranking is advisory.
3. Creating real work from an alternative SHALL go through the existing human approval gate and is out of this module.

### R12 GhostMind integration
1. THE investigation assistant SHALL answer questions about a cut by calling GhostMind's read-only tools over a historical data port, so every claim cites records as of that cut (ADR 0027 grounding).
2. Claims that cite unknown records SHALL be rejected and counted. The assistant SHALL never approve, execute or write to the ledger.
3. Scenario interpretation SHALL be a separate output labeled "SCENARIO INTERPRETATION (SIMULATED)", grounded in the scenario result table, and SHALL be `EXPERIMENTAL`.
4. WHEN no permitted model is available, THE assistant SHALL return a deterministic evidence digest (counts, anomalies, pinned events) labeled as rule-based, not model output.

### R13 Interactive timeline UI
1. THE UI SHALL provide a scrubber, play/pause/step controls, speed selection, axis selection, event filters (type, actor, aggregate, status, anomalies), asset selection and links from each event to its signed source (id, signature verification state, payload).
2. THE UI SHALL show SIMULATED labels on scenario results and telemetry, and the cut semantic currently shown.
3. THE UI SHALL be keyboard operable and expose state to assistive technology.

### R14 Verification
1. THE system SHALL be verified for deterministic replay, historical consistency across checkpoint positions, concurrent event handling, and scenario isolation with property-based tests and a tripwire on every non-read ledger operation.
