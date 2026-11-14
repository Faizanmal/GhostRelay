# Requirements: Deterministic Simulation Harness (`packages/sim`)

## Introduction
Seeded multi-node simulator with virtual clock, network and storage faults. It is the test oracle for convergence, idempotency, authorization and replay. Architecture: `docs/architecture/11` §2.1, ADR 0016.

## Requirements

### R1 Determinism
1. WHEN a scenario runs twice with the same seed and parameters, THE harness SHALL produce identical event sets, logs and state hashes.
2. THE harness SHALL obtain time only from `VirtualClock` and randomness only from a seeded `Rng`.
3. IF a test fails, THEN THE harness SHALL print the seed and a minimal scenario script that reproduces it.

### R2 Fault model
1. THE `VirtualNetwork` SHALL support drop, duplicate, reorder, delay, corrupt, partition and heal, per link and per direction.
2. THE `VirtualClock` SHALL support per-node offset and drift, and jumps (forward and backward).
3. THE harness SHALL support crash-and-restart of a node at injected persistence boundaries.

### R3 Oracles
1. WHEN all faults are healed and the network is quiesced, THE oracle SHALL assert equal event sets, equal `lin`, equal projection state hashes, and equal Automerge heads/state per document across nodes.
2. THE oracle SHALL assert zero applied events with `AuthCausal != VALID`.
3. THE oracle SHALL compare optimized implementations with reference models (authority evaluator, linearizer, projector folds).

### R4 Generators
1. THE harness SHALL provide fast-check arbitraries for event DAGs, authority histories (including concurrent revokes), Automerge change streams, workflow definitions and fault schedules.
2. Failing seeds SHALL be storable as regression fixtures that run in every CI.

### R5 Scale and reporting
1. THE harness SHALL run ≥ 500 seeds with ≥ 5 nodes in CI nightly and ≥ 50 on pull requests, and report counts and raw results through `record-report`.
2. THE harness SHALL NOT claim performance results from virtual time.
