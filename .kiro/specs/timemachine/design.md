# Design: TimeMachine
Decision record: `docs/adr/0029-timemachine-reconstruction-and-scenarios.md`.

## Package layout
`packages/timemachine` depends on `@ghostrelay/kernel` (core entry) only, plus `zod` and `dexie`. It never imports another module (invariant 9). Domain knowledge (twin, GhostMind) enters through ports implemented in the composition root `apps/web/src/lib/timemachine/`.

| File | Responsibility |
| --- | --- |
| `ledger.ts` | `LedgerView` port (read-only), `prepare()` builds `PreparedLedger`: upcast payloads, vector clocks, status, four time axes |
| `times.ts` | Time model, `ReceiptLog`, `ReceiptRecorder`, anomaly flags |
| `cut.ts` | Cut kinds, resolution to an id set, causal closure |
| `checkpoints.ts` | Checkpoint store port, in-memory store, builder |
| `replay.ts` | `Replayer` (stateAt), `Cursor` (incremental stepper), `HistoricalState` |
| `playback.ts` | Deterministic playback state machine over a chosen axis |
| `authority.ts` | Members and roles as of a cut, SUSPECT highlighting |
| `causal.ts` | Causal graph, ancestors, descendants, concurrency, conflicts, layout |
| `diff.ts` | State and event diff, evidence artifact |
| `snapshots.ts` | Snapshot records, verification |
| `scenario.ts` | Synthetic events, `Fork`, outcome hash, alternatives comparison |
| `lens.ts` | `Lens` port: domain evaluation of a state (twin lens lives in the web composition root) |
| `workspace.ts` | Investigation workspace model and export |
| `session.ts` | `replay.session.recorded` event definition, `recordSession` via an `Appender` port |
| `store.ts`, `dexie.ts` | Persistence port, memory and IndexedDB adapters (checkpoints, snapshots, workspaces, receipts) |
| `guard.ts` | Tripwire wrappers used by tests and by the runtime |

## Read-only by construction
The fork cannot write because it has no write path: `LedgerView` exposes `linearized()` and `eventStatus()` only; `ProjectionEngine` instances are in memory with no `Persistence`; rows are deep-frozen by the engine; no effect executor is reachable from this package. `guard.ts` wraps a real kernel in a Proxy that throws on any member other than the two read methods, and records calls. The runtime always passes the guarded view, so a regression fails loudly (P-REPL-2).

## Time model
```
EventTimes { occurredAt, occurredSource: "payload"|"wall", observedAt, lamport, linIndex, receivedAt|null }
```
`occurredAt` comes from a configurable list of payload keys (`occurredAt`, `at`), else `header.wall`. TwinForge's `at` is a simulator clock, which is why occurrence and observation differ and are never merged. Flags: `skew` (|occurred − observed| > 5 min default), `late` (receipt − observed > 5 min default), `inversion` (occurred earlier than a causal ancestor's occurred, signed claims contradicting causality).

## Cuts
| Kind | Set | Stable under late events? |
| --- | --- | --- |
| `causal` `{ids}` | closure of `ids` via vector clocks | yes (P-REPL-4) |
| `position` `{k}` | first k events of `lin(S)` | no, labeled |
| `occurred` `{t}` | events with occurredAt ≤ t | no, labeled |
| `received` `{t}` | events with a known receipt ≤ t | yes for this node, labeled |

A cut resolves to a `Set<string>` of event ids. State is the fold of `lin` restricted to that set, VALID only unless `suspect: "include"`.

## Checkpoints
Rolling digest `d0 = 0^64`, `d(i+1) = sha256(d(i) || id(i))` over the folded subsequence (the same as `ProjectionEngine`). A checkpoint stores `{position, digest, state, stateHash, signature}` where `signature` is the projector set signature. To reconstruct a subsequence `sub`, compute its rolling digests and pick the largest position whose digest is in the store; `ProjectionEngine.load(sub, snapshot)` re-verifies state hash and prefix digest before using it and falls back to a fold from empty. A checkpoint is therefore valid for every cut that shares the prefix, not only for the live log (P-REPL-3, P-TM-2).

## Cursor
`Cursor` keeps one engine. Moving to a cut whose subsequence extends the current one appends (`engine.update`). Any other move restarts from the nearest checkpoint. Backward steps are restarts, so a step costs at most one checkpoint interval.

## Scenario model
```
ScenarioDefinition { id, name, base: Cut, overrides: Override[] }
Override { label, type, aggregate, payload }   // a synthetic event
```
`Fork.run(def)`: resolve base cut → `Replayer.stateAt` → a new engine loaded with the base subsequence → append synthetic events (lamport above every base event, dev `SYNTHETIC`, vector clock = merge of the whole base + own entry, so projectors see the overrides as informed by everything in the cut). Payloads are validated by the same registry as real events; `definition.roles` are reported as `requiredRoles`, authorization is `assumed`. Result:
`{ simulated: true, label, baseStateHash, overridesHash, resultStateHash, diff, rejected[], assumptions[], outcomeHash }`, with `outcomeHash = H(canonical({baseStateHash, overridesHash, resultStateHash, lens metrics}))`.

Synthetic events carry ids that are 64-hex (the engine digest needs hex) and live in a distinct wrapper `{synthetic: true}`; they are never passed to `Kernel.ingest` (no API accepts them).

## Lens port
```
Lens<V> { id; version; evaluate(state: RowSource): V; metrics(v: V): Record<string, number>; alternatives?(v: V, state): ScenarioDefinition[] ... }
```
The twin lens (web composition root) builds `TwinModel`, derives operational states, computes impact and single points of failure, and generates recovery alternatives using TwinForge's published functions. Metrics are safe integers.

## GhostMind integration (composition root)
`HistoricalDataPort` implements GhostMind's `DataPort` over a `HistoricalState` (assets, incidents, tasks, alerts, events limited to the cut, telemetry empty unless supplied). `InvestigationAssistant` calls `callTool` as the `investigator` agent, builds prompts from `SYSTEM_PROMPTS.investigator` with `dataBlock`, parses with `parseModelJson`, validates with `checkClaims`, and returns accepted findings, rejected claims and the tool log. No `mind.run.*` events are written, so nothing touches the ledger. Without a provider it returns a rule-based digest. `ScenarioInterpreter` uses a TimeMachine prompt, grounds claims on `sim:` refs, and labels all output.

## Persistence
IndexedDB database `gr-timemachine-<ws>` (Dexie): `checkpoints`, `snapshots`, `workspaces`, `receipts`. All derived or local: dropping the database loses no fact, only convenience.

## Sequence
```mermaid
sequenceDiagram
  participant U as User
  participant TM as TimeMachine
  participant L as LedgerView (read-only)
  participant C as Checkpoints
  participant F as Fork (in memory)
  U->>TM: select cut
  TM->>L: linearized(), eventStatus()
  TM->>C: find largest matching prefix digest
  TM->>F: load(sub, checkpoint) and fold the rest
  U->>TM: add overrides
  TM->>F: append synthetic events
  F-->>U: result labeled SIMULATED, outcome hash
  U->>TM: record session
  TM->>L: Appender.append replay.session.recorded (metadata only)
```

## Correctness properties
| Id | Property | Test |
| --- | --- | --- |
| P-TM-1 | `stateAt(causal(ids))` equals a reference fold of `lin` restricted to closure(ids), for random DAGs and ids | PBT with reference model |
| P-TM-2 | A corrupted, foreign or stale checkpoint never changes the state hash | PBT + tamper unit tests |
| P-TM-3 | State at every position is identical with checkpoints at any interval, and from empty | PBT |
| P-TM-4 | Playback visits positions in order and is deterministic; seek(k) equals stepping k times | PBT |
| P-TM-5 | The same overrides on the same cut yield the same `outcomeHash` regardless of replay order of construction | PBT |
| P-TM-6 | Running a scenario leaves the live kernel's state hash, event count and call log unchanged; two forks do not influence each other | tripwire + PBT |
| P-TM-7 | Concurrent events (neither in the other's closure) are reported concurrent; an event is never concurrent with its ancestors or descendants; the relation is symmetric | PBT with reference vector clocks |
| P-TM-8 | Diff is antisymmetric (added/removed swap), empty for equal cuts, and applying it to A's rows yields B's rows | PBT |

## Performance
Fork cost is bounded by the checkpoint interval. Measurements are recorded under `docs/test-reports/` with hardware and dataset size; no target is asserted without a baseline.

## Testing
PBT with a naive reference fold. Tripwire tests on every kernel method other than the two reads. Tamper tests for checkpoints and snapshots. Web composition tests drive a real kernel with the twin and FieldOps projectors. Playwright E2E for the UI flows.

## Dependencies
needs K-05 (kernel), TF-06 (twin), GM-07 (GhostMind tools). Feeds Blackout Labs and Command Center.
