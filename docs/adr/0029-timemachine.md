# ADR 0029 — TimeMachine: replay, cuts and scenario forks over the ledger

Status: Accepted (implemented 2026-11-19). **Recorded retroactively on 2026-12-03**: the code, capability matrix and `docs/phase-gates/timemachine-completion.md` cite ADR 0029, but the file was never committed. This record states only what the implementation and that gate document show; it adds no new decision.

## Context

Investigators need to see the operational state at a past moment and try "what if" changes without affecting the live system. Architecture invariant 6 requires that effects come only from the keyed outbox, never from replay, rewind or forks.

## Decision (as implemented in `packages/timemachine`)

1. **Depends on the Ghost Kernel only** (`src/index.ts`). It reads the signed ledger and folds projections; it never writes to the live ledger.
2. **Time axes and cuts.** State can be reconstructed at a causal cut, a position in the deterministic linearization, a Lamport/HLC axis value, or an occurred/received time (`Cut` in `src/cuts.ts`). Wall clocks are treated as untrusted labels (ADR 0008).
3. **Deterministic replay** (property P-TM-1): the same events and cut give the same state. Snapshots and checkpoints speed up reconstruction and are rebuildable.
4. **Scenario forks** apply edits to a copy of the folded state. Forks never emit effects (invariant 6) and are labeled as scenarios in the UI.
5. **Investigation workspaces** are exported and imported as files with a digest.

## Consequences

- Evidence: `docs/test-reports/2026-11-19-timemachine-tests.txt`, `2026-11-19-timemachine-e2e.txt`; web composition tests in `apps/web/src/lib/timemachine`.
- Open items are in `docs/phase-gates/timemachine-completion.md` ("Known Limits and Unimplemented").
