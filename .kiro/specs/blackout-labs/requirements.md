# Requirements: Blackout Labs (controlled resilience and chaos testing)

## Introduction
Scoped, abortable, reproducible experiments that inject faults into RelayNet, clocks and dependencies, and assert resilience properties. Architecture: `docs/architecture/10` §3, ADR 0010, threat T-E6.

## Requirements

### R1 Safety
1. EXPERIMENTS SHALL declare scope (node ids), faults, assertions, `maxDurationMs` and rollback. THE system SHALL refuse experiments lacking any of these.
2. Faults SHALL run only on nodes in `lab` mode. Running on a non-lab node SHALL require a T3 approval with M-of-N attestation (ST-LAB-1).
3. WHEN the abort control is used or `maxDurationMs` elapses, THE system SHALL remove all faults and verify baseline restoration within a bounded time.
4. THE system SHALL refuse to inject faults that persistently modify the ledger (no data corruption of stored events). `corrupt` faults SHALL apply only to in-flight frames.

### R2 Faults
1. Supported faults: partition, delay, drop, duplicate, reorder, frame corruption (in-flight), clock skew (virtual clock in sim, `Clock` port override on lab nodes), inference-down, storage-slow (sim).
2. In the simulation environment, runs SHALL be reproducible by seed (AC-BL-2).
3. OS-level network chaos (e.g. Linux traffic shaping) SHALL be `EXPERIMENTAL`, Linux-only, and off by default.

### R3 Assertions
1. Assertions SHALL be machine-checkable: convergence time bound, no data loss (event set equality), no VALID unauthorized events, approval gates held, UI/status reports degraded states, SUSPECT marking for scripted revocation scenarios.
2. Reports SHALL be generated only from recorded results (AC-BL-3).

### R4 Records
1. THE system SHALL append `lab.experiment.defined|started|ended|aborted` and `lab.report.published` events and attach report blobs.

### R5 Library of scenarios
1. THE system SHALL ship scenarios: site partition and heal, flapping link, clock skew ±1h, revoked device during partition, inference down, duplicate/reorder storm, twin sensor loss.

### R6 UX
1. THE UI SHALL show a persistent "LAB MODE" banner while faults are active, an always-visible abort control, and the experiment state machine.
