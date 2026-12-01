# Design: TwinForge

Revision 2026-11-15 (ADR 0024). Replaces the React Flow canvas design.

## Packages and boundaries

| Package | Contents | Depends on |
| --- | --- | --- |
| `packages/twinforge` | `schema` (kinds, metrics, entity Zod), `events` (twin.* definitions), `projector` (`tw_*` tables), `graph` (impact, SPOF), `telemetry` (reading schema, ingest, store port, memory store), `simulator` (pure generator, scenarios), `rules` (threshold, EWMA, CUSUM, staleness), `state` (derivation), `engine` (ingest → rules → ledger), `history` (reconstruction), `commands` (editor commands), `seed` (demo warehouse), `mqtt` (publisher, subscriber), `dexie` (browser telemetry store) | kernel, zod, mqtt, dexie, @noble/hashes |
| `packages/twin-assets` | Procedural GLB generator and optimizer (glTF-Transform + meshoptimizer), manifest | dev-time only |
| `apps/web` `/twin/[ws]` | R3F scene, 2D plan, inspector, charts, editor, timeline, trigger outbox (composes TwinForge with FieldOps) | twinforge, fieldops, kernel |

TwinForge never imports FieldOps. The web app composes both: the trigger outbox calls the FieldOps command API.

## Data authority

| Data | Authority | Notes |
| --- | --- | --- |
| Entities, relationships, positions | Ledger (`twin.entity.*`, `twin.relationship.*`) | Per-property resolution by linearization, overridden values in history |
| Simulator config and scenarios | Ledger (`twin.sim.*`) | Lets any node regenerate identical readings |
| Alerts, assertions, triggers | Ledger | Deterministic `alertKey` |
| Raw readings | Local telemetry store (IndexedDB) | Not facts. Pruned by retention, regenerable from the simulator config |
| Derived state, impact | Computed from projection + T_ref | Never stored as facts |

Every twin event payload carries `at`, the author's twin clock (simulator ms). History orders by linearization and filters by `at`. `at` is a claim, like `wall`, and is never used for authorization (clock policy, ADR 0008).

## Units
All values are integers. Readings use milli-units (`v = 21500` means 21.5 °C). Positions are millimetres, Y up, rotation in whole degrees. No floats in signed data (invariant 7).

## Simulator
`sample(config, stream, tick, schedule) → Reading | null`, pure. Noise from a counter-based generator: SHA-256(`seed|streamId|n`) → uint32 (no state, no custom PRNG). Smooth noise is linear interpolation between lattice points every 16 ticks plus small per-tick jitter. A stream profile defines base, amplitude, daily cycle and noise. Scenarios modify streams of their target and its dependents:

| Scenario | Effect | Expected detection |
| --- | --- | --- |
| `normal` | none | no alerts |
| `overheat` (target HVAC or zone) | zone temperatures ramp +12 °C over 25 % of duration, hold, ramp down | threshold warn/crit on temperature, EWMA spike |
| `degradation` (target drive) | vibration and bearing temperature drift linearly, then trip (power 0) for the last 15 % | CUSUM drift warn, then threshold crit |
| `disconnection` (target gateway) | streams of sensors connected to the gateway produce no readings | `stale` alerts, state `unknown` |
| `recoverable_failure` (target MCC/panel) | power and current of powered entities drop to 0, then return | crit alerts, impact on dependents, then clear |

## Rule engine
Per stream state machine `clear → pending → raised → clearing → clear`. A threshold rule raises when the window average crosses `raise` for `holdMs`, clears when it crosses back past `clear` for `holdMs`. Raise and clear levels differ (band), so signals inside the band cannot flap (property test). EWMA: mean/variance with α = 1/8 in integer arithmetic; spike when |z| ≥ 4 after 30 warm-up samples, clears when |z| < 2 for `holdMs`. CUSUM: one-sided upper sum S = max(0, S + (x − μ0 − k)), raise at S > h, μ0 learned from the first 60 samples. Staleness: evaluated on every tick against T_ref.

`alertKey = sha256(ruleId|entityId|windowStart)`, `windowStart = floor(ts / windowMs) × windowMs` of the reading that raised. Before appending, the engine checks the projection; the projector also ignores a second `raised` for the same key (dedup across nodes).

## State derivation
```mermaid
stateDiagram-v2
  [*] --> unknown
  unknown --> nominal: fresh data, no open alerts
  nominal --> degraded: warn alert raised
  degraded --> failed: crit alert raised
  failed --> degraded: crit cleared, warn open
  degraded --> nominal: all cleared
  nominal --> unknown: stale alert
  degraded --> unknown: stale alert
  failed --> unknown: stale alert
  nominal --> maintenance: twin.state.asserted
  maintenance --> nominal: assertion expired or cleared
```
Precedence: maintenance > failed > degraded > unknown > nominal. Entities without streams are `unmonitored`. `impacted` is an overlay from impact analysis of failed upstream entities.

## Graph analytics
Dependency direction: `A depends_on B`, `A powered_by B`, `B feeds A` all mean "A fails if B fails". `B backs_up C` means a dependent of C survives C failing while B is healthy. Impact = BFS from failed entities over reversed dependency edges, skipping protected nodes, recording a parent pointer to explain each path. SPOF = entity with no healthy backup whose impact set contains a high or critical entity. Reference: naive fixpoint in tests.

## Triggers (keyed outbox)
```mermaid
sequenceDiagram
  participant E as Rule engine (device)
  participant L as Ledger
  participant H as Human operator
  participant O as Outbox (web app)
  participant F as FieldOps
  E->>L: twin.alert.raised (crit, entity criticality high)
  E->>L: twin.trigger.proposed (id = trg-<alertKey[0..24]>)
  H->>L: twin.trigger.decided approve
  O->>F: workorder.create (id = wo-<triggerId>)
  O->>L: twin.trigger.executed {workorder id}
  Note over O: On open: approved by this device and not executed -> check fo_workorders, create if missing, then record executed
```

## History reconstruction
`reconstruct(events, T)`: fold the linearized twin events with `at ≤ T` through the same projector logic into a fresh table set, then derive state with T_ref = T. Readings at T come from the telemetry store or, when pruned, from the simulator. Property: reconstructing at T_max equals the live projection.

## MQTT
Topic `gr/v1/sim/<simId>/<entityId>/<metric>`, JSON payload `{s, t, v, q, simulated: true, seq}`, QoS 1. Config published retained on `gr/v1/sim/<simId>/config`. The Node CLI `twin-sim` publishes; `twin-broker` runs a development broker (aedes, TCP 1883 and WebSocket 8883, bound to 127.0.0.1, no auth: development only). The Compose Mosquitto service requires a password and has no WebSocket listener; browser use of it is deferred (C-36).

## UI
- `/twin` lists local field workspaces; `/twin/[ws]` opens the twin on the same local runtime as FieldOps.
- Scene: one `InstancedMesh` per model key (racks share one draw call), status beacons as instances, heatmap as a `DataTexture` on the floor, dependency lines as one `LineSegments`. Selection uses instance ids from raycasts.
- Kit loading: each GLB node carries the `KHR_mesh_quantization` dequantization (scale + offset) as its transform. Instance matrices are `entity × mesh.matrixWorld`, keeping that transform (revision 2026-11-18; cancelling it drew every model as a unit box).
- The 3D scene mounts on first use and then stays mounted while the 2D plan is shown (`active=false`, memoized, no renders). Unmounting the R3F tree with drei `Html` portals raised a React DOM `removeChild` error, and remounting re-decodes the GLB. A `webglcontextlost` after unmount (R3F's own disposal) is ignored.
- Demo seeding writes `twin.sim.configured` last, so "configured" means "complete"; an interrupted seed resumes and skips entities and relationships that already exist.
- 2D: SVG plan with the same data, drag for editing. Auto-selected when `WebGL2RenderingContext` is unavailable.
- Accessibility: entity table, keyboard selection (Tab/Enter, `[`/`]` to cycle), focus-visible styles, labels on all controls.

## Testing
Vitest + fast-check in `packages/twinforge`; MQTT integration test through an in-process aedes broker; Playwright journey in `apps/web/e2e/twin.spec.ts` (WebGL via SwiftShader in headless Chromium) and a performance probe (`twin-perf.spec.ts`) recording frame times, draw calls, renderer and scene-graph triangles, instance counts, simulation-loop timings and hardware. Browser tests run with `pnpm --filter @ghostrelay/web e2e:twin` (own config: web server only, never reused, 30 s action timeout) after `pnpm build`.

## Dependencies
Builds on kernel K-10/K-11 equivalents (ADR 0021) and FieldOps (ADR 0023). Feeds GhostMind, TimeMachine, Command Center.
