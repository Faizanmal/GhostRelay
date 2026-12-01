# Requirements: TwinForge (interactive digital twins)

## Introduction
TwinForge is an interactive digital twin of an industrial warehouse: a typed entity graph with spatial coordinates, telemetry, derived operational state, dependencies and history, rendered in 3D (Three.js / React Three Fiber) with a 2D fallback. Twin structure, alerts, approvals and simulator configuration are signed ledger events on the Ghost Kernel. Raw telemetry is a local time-series store, not ledger facts (ADR 0013). Architecture: `docs/architecture/07-digital-twin.md`, ADR 0013, ADR 0024. Events: `twin.*` (`docs/api/events-catalog.md`).

**Honesty constraint.** No real industrial equipment is connected. Every reading in this release comes from the deterministic simulator and carries `simulated: true`; the UI labels it `SIMULATED` everywhere it is shown. Real-device adapters stay `EXPERIMENTAL` until verified against a real device.

Revision 2026-11-15: rewritten for the 3D twin, MQTT simulator, editor, asset pipeline and workflow triggers. The earlier React Flow canvas (R6 of revision 1) is replaced by R7/R8. Deferred items are listed in R12, not dropped.

## Glossary
- **Entity**: a twin element (zone, rack, conveyor, drive, panel, sensor, access point, ...), defined by a kind.
- **Stream**: a telemetry series of one metric on one entity (e.g. `cv-03.vibration`).
- **Twin clock / T_ref**: the time used for staleness and history. In this release it is the simulator clock (tick index × period from a ledger-recorded epoch).
- **Scenario**: a ledger-recorded fault injection on the simulator (overheat, degradation, disconnection, recoverable failure).
- **Trigger**: an automation proposal raised from an alert (e.g. "open a maintenance work order") that runs only after a human approves it.

## Requirements

### R1 Entity schema and definition
1. THE system SHALL define a kind catalog covering zones, storage racks, conveyors and sorters, drives and machines, maintenance areas and workbenches, electrical infrastructure (utility feed, switchgear, transformer, MCC, UPS, distribution panels), environmental and condition sensors, IoT gateways, and operational access points (dock doors, personnel gates, emergency exits).
2. WHEN an authorized user defines an entity, THE system SHALL append a signed `twin.entity.defined` event with kind, name, tag, zone, position (integer millimetres), rotation (integer degrees), model key, criticality, properties, streams and an optional link to a physical asset record (`rm_assets`), validated against the kind schema (allowed metrics, property types).
3. WHEN entities are updated, moved or retired, THE system SHALL append `twin.entity.updated`, `twin.entity.placed` or `twin.entity.retired`; concurrent edits of one property SHALL resolve by linearization order with the overridden value kept in the entity history.
4. WHEN a relationship is defined or removed, THE system SHALL append `twin.relationship.defined|removed` with one of `depends_on`, `powered_by`, `feeds`, `monitors`, `located_in`, `backs_up`, `connected_to`; self-loops and unknown entities SHALL be rejected by the command layer.
5. Retiring an entity referenced by relationships SHALL produce a warning, and dangling relationships SHALL be hidden from analytics and the UI while retained in the ledger.

### R2 Telemetry ingest
1. THE ingest SHALL validate every reading by schema (stream id, integer timestamp, integer milli-unit value, quality, mandatory boolean `simulated`), reject unknown streams, bound batch size (≤ 2000 readings) and store accepted readings in the local telemetry store.
2. THE ingest SHALL drop exact duplicates (same stream and timestamp) and SHALL count rejected readings with reasons.
3. THE telemetry store SHALL support range queries per stream, latest value, and retention pruning, on memory (tests) and IndexedDB (browser).

### R3 Deterministic simulator and MQTT
1. THE simulator SHALL be a pure function of (seed, epoch, period, scenario schedule, stream definition, tick): the same inputs SHALL yield bit-identical readings on any node.
2. THE simulator SHALL support scenarios: normal operation, abnormal temperature, equipment degradation, device disconnection, and recoverable failure. Scenario schedules SHALL be ledger events so any node can regenerate the same history.
3. THE simulator SHALL publish readings over MQTT (MQTT.js client, QoS 1, topic `gr/v1/sim/<simId>/<entityId>/<metric>`) and the twin SHALL subscribe over MQTT (TCP in Node, WebSocket in browsers). Every MQTT payload SHALL carry `simulated: true` and the topic SHALL contain `sim`.
4. WHEN no broker is reachable, THE browser twin SHALL run the same simulator locally so the twin keeps working offline.
5. Every reading, alert, chart and badge that derives from simulated data SHALL be labeled `SIMULATED`, and the UI SHALL state that no physical equipment is connected.

### R4 Rules, anomaly detection and state
1. THE rule engine SHALL support windowed threshold rules with separate raise and clear levels (hysteresis band) and a minimum hold time, and SHALL not flap on signals oscillating inside the band.
2. THE system SHALL detect anomalies with an EWMA z-score detector (spikes) and a CUSUM detector (slow drift / degradation) per stream.
3. WHEN a stream has no reading for its staleness window relative to T_ref, THE system SHALL raise a `stale` alert, and the entity's state SHALL become `unknown`, never a guessed value.
4. WHEN a rule or detector transitions, THE system SHALL append `twin.alert.raised|cleared` with `alertKey = sha256(ruleId, entityId, windowStart)` so nodes observing the same stream deduplicate.
5. Entity state SHALL be derived: `maintenance` (active human assertion) over `failed` (open critical alert) over `degraded` (open warning) over `unknown` (stale) over `nominal`; entities without streams are `unmonitored`. Upstream failures SHALL mark dependents as `impacted` without changing their own state.
6. Human state assertions SHALL require an operator role, a reason and an expiry compared with T_ref.

### R5 Graph analytics
1. THE system SHALL compute downstream impact over dependency edges (`depends_on`, `powered_by`, reversed `feeds`) with an explanatory path per impacted entity, honoring `backs_up` redundancy, and SHALL match a reference BFS on generated graphs.
2. THE system SHALL list single points of failure: entities without a working backup whose failure impacts at least one high or critical entity.

### R6 Workflow triggers (human approval gate)
1. WHEN a critical alert opens on an entity with high or critical criticality, THE system SHALL append `twin.trigger.proposed` (deterministic id from the alert key) proposing a maintenance work order.
2. A trigger SHALL execute only after a human operator approves it (`twin.trigger.decided`); approval and rejection are signed ledger events. Agents and automation SHALL never approve.
3. WHEN approved, THE application SHALL create the FieldOps work order through the keyed outbox (deterministic work order id), then append `twin.trigger.executed`; a crash between the two SHALL be repaired on the next open without creating a second work order. Replay and history views SHALL never execute effects.

### R7 3D interaction
1. THE twin SHALL render an original warehouse in 3D from optimized GLB assets, with orbit/pan/zoom camera controls, preset views, and keyboard shortcuts.
2. Clicking (or choosing from the entity list) SHALL select an entity and open an inspector with schema fields, state, live readings, alerts, dependencies and history.
3. THE twin SHALL show status overlays (state color beacons, `SIMULATED` and `STALE` badges), a floor heatmap of a chosen metric (temperature, humidity) interpolated from sensors, and dependency lines for the selection (upstream and impact).
4. THE inspector SHALL chart a stream over a selectable window with alert thresholds.
5. THE twin SHALL offer a historical mode: scrubbing the timeline reconstructs entity state, positions, alerts and readings at T from the ledger and the telemetry store (regenerated from the simulator when pruned), and pauses live effects.
6. WHEN WebGL is unavailable, or the user chooses it, THE twin SHALL render a 2D floor plan with the same selection, overlays and inspector, plus an accessible entity table.

### R8 Twin editor
1. In edit mode, an operator SHALL move and rotate entities (3D gizmo or 2D drag, grid snap), add entities from the kind catalog, edit fields, retire entities, and define or remove relationships; every edit is a typed command producing signed events.

### R9 Asset pipeline and licenses
1. 3D assets SHALL be original, generated by a reproducible script into GLB, optimized (dedup, weld, quantization, meshopt compression), with a manifest recording triangle counts, byte sizes, SHA-256 and license.
2. THE repository SHALL track the license and provenance of every asset in `docs/assets/licenses.md`. Third-party assets SHALL not be added without an OSI-compatible or CC0/CC-BY license recorded there.
3. Blender SHALL be used where it adds value (hand-modeled assets). WHEN Blender is not available, THE gap SHALL be recorded in `docs/blockers.md` with the procedural alternative.

### R10 Offline behavior
1. After the page has loaded, THE twin SHALL keep simulating, evaluating rules, appending ledger events and rendering with the network offline, and SHALL show the same history after reload.

### R11 Testing
1. Tests SHALL cover: simulator reproducibility; rule non-flapping (property); alert dedup across nodes; impact vs reference BFS (property); projector determinism under reordering (property); historical reconstruction equal to the live projection (property); MQTT end to end through a real broker; browser e2e for selection, inspection, telemetry updates, 2D fallback, history, editor and offline mode; rendering performance with hardware recorded.

### R12 Deferred (not in this release)
1. Kinds as ledger events (`twin.kind.defined`): the kind catalog is versioned code in this release.
2. Layout as an Automerge document (ADR 0013): positions are ledger events in this release (C-35).
3. Scenario what-if engine on forked projections (needs TimeMachine TM-02).
4. Digest job `twin.reading.summarized` and real HTTP/file adapters.
5. Human-device attestation (T2) for approvals: approvals are signed by the approver's device.
