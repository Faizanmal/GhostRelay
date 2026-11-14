# ADR 0016 — Testing and simulation strategy

Status: Accepted (2026-11-14)

## Decision
- Test levels: unit, property, integration, deterministic simulation, E2E, performance, security (details in `docs/architecture/11`).
- Every correctness property in `docs/architecture/13` must have a test before its owning phase gate.
- Deterministic simulation harness (`packages/sim`) with virtual clock/network/RNG is built in Phase 1-2 *before* RelayNet features, so sync is developed against the oracle.
- Reference (naive) models for authority, linearization and projection folds.
- Raw reports recorded by script, never hand-written. Seeds of failures committed as regressions.
- PBT uses fast-check 4.10.2 with `numRuns` ≥ 1000 in CI for core laws.

## Alternatives
Jepsen/Elle-style black-box testing on containers: complementary, in `rig` environment for E2E only. Formal TLA+ model: optional, `EXPERIMENTAL`.

## Consequences
Upfront investment in test infrastructure (parallelizable, `sim` is a separate spec).

## Validation
Phase gates in `docs/roadmap.md` and `docs/acceptance-criteria.md`.
