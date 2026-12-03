# ADR 0030 — Blackout Labs: scoped fault experiments and an in-browser lab on real nodes

Status: Accepted. Parts 1 to 4 were implemented 2026-11-21 and are **recorded retroactively on 2026-12-03** (the code cited ADR 0030 but the file was never committed). Parts 5 to 8 are decisions made on 2026-12-03 during the acceptance audit.

## Context

Blackout Labs must show, safely and reproducibly, that GhostRelay keeps working through outages and converges afterwards. Security steering requires chaos tests to be scoped to owned targets, with a rollback or abort path. The 2026-12-03 audit found the package was a library with no transport adapter, no UI, a watchdog that left faults active, and a restore step that always reported success.

## Decision

1. **Definitions are complete or rejected.** An experiment declares scope (node ids), faults, assertions, a watchdog bound (`maxDurationMs`) and a rollback timeout. Zod validation and `isComplete` refuse partial definitions.
2. **Faults are in-flight only and held in memory.** A per-node `FaultInjector` holds the active faults; nothing stored is modified. A process restart removes all faults.
3. **State machine:** defined → armed → running → restoring → verified | failed | aborted.
4. **Reports come from recorded results only.** A run passes only if restoration was verified and every recorded assertion passed. A run with no assertions, or an aborted run, never passes.
5. **The watchdog removes faults itself** when `maxDurationMs` expires and moves the run to `restoring`. Faults never outlive the bound.
6. **Restoration is verified, not assumed.** `restore(probe)` clears every fault, then waits until `probe()` (in the lab: all nodes have the same linearized event ids and state hash with nothing pending) succeeds within `restoreTimeoutMs`. Otherwise the run is `failed`.
7. **Transport adapter.** `faultyLink` decorates one end of any link with the RelayNet `Link` shape (structural type, no runtime import from RelayNet). It applies partition (directional), drop, duplicate, corrupt, delay and reorder from the sending node's injector.
8. **In-browser lab (`/lab`).** `runLabExperiment` creates fresh in-memory Ghost Kernels, each with a new Ed25519 device key and its own signed ledger, synchronized by real RelayNet sessions over the in-memory `LoopbackNetwork` through `faultyLink`. Only the network is SIMULATED, and it is labeled so in the UI. Lab mode means that every node exists only for the run, so no production node, ledger or link can be affected; this is the scope guarantee. Scenarios whose faults or assertions the lab cannot apply (clock skew, inference down, sensor loss, revocation/SUSPECT) are shown as not runnable instead of being simulated with fake results.

## Alternatives considered

- **Faults on real WebRTC or WebSocket links in the user's field workspace.** Rejected for the demo: it would touch real data, and the T3 approval path for non-lab nodes (BL-02) does not exist yet.
- **Linux tc/netem rig (BL-10).** Stronger realism, but it needs Linux hosts and is out of reach before the deadline; recorded in `docs/blockers.md`.

## Consequences

- Evidence: `docs/test-reports/2026-12-03-blackout-lab-tests.txt` (65 tests, including three network scenarios on real kernels), `2026-12-03-lab-e2e.txt` (browser run to a PASS report, abort, no CSP violations).
- Not done: signed ledger events for runs (BL-01), the T3 approval path (BL-02), clock, inference and sensor fault adapters (BL-03, BL-08), the multi-process rig and netem (BL-07, BL-10).
