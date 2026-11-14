# 07 — Digital Twin Entity Model (TwinForge)

## 1. Concepts

A **twin** is a typed graph of operational entities (infrastructure, sites, services, equipment) with live-derived state, rules, and simulation capability. Definition changes are ledger events. Live state is a projection of telemetry and events. Layout and notes are Automerge documents (see 02).

## 2. Entity model

```mermaid
erDiagram
  TWIN ||--o{ ENTITY : contains
  ENTITY ||--o{ PROPERTY : has
  ENTITY ||--o{ STREAM : emits
  ENTITY ||--o{ RELATIONSHIP : "src of"
  ENTITY ||--o{ RELATIONSHIP : "dst of"
  KIND ||--o{ ENTITY : types
  KIND ||--o{ PROPERTY_DEF : declares
  KIND ||--o{ STATE_MACHINE : "operational states"
  RULE }o--o{ ENTITY : "evaluates"
  RULE ||--o{ ALERT : raises
  STREAM ||--o{ READING : "append-only"
  SCENARIO ||--o{ OVERRIDE : applies
  ENTITY ||--o{ DOC_REF : "annotated by"
  TWIN {
    string twinId
    string name
    int definitionVersion
  }
  ENTITY {
    string entityId
    string kind
    string name
    string site
    string zone
  }
  RELATIONSHIP {
    string relId
    string rel "depends_on|feeds|located_in|connected_to|backs_up"
  }
  STREAM {
    string streamId
    string unit
    string source "real|simulated"
  }
  RULE {
    string ruleId
    string expr "deterministic expression"
    int hysteresisMs
  }
  STATE_MACHINE {
    string states "unknown|nominal|degraded|failed|maintenance"
  }
```

- **Kinds** are versioned schemas (`twin.kind.defined`): property definitions with types and units, allowed relationship types, and the operational state machine.
- **Entities** and **relationships** are created/changed/retired by ledger events (`twin.entity.defined`, `twin.relationship.defined`, `twin.entity.retired`).
- **Operational state** per entity is derived: `unknown` if stale telemetry, else the result of rule evaluation, overridden by explicit `twin.state.asserted` (human, with reason and expiry).

## 3. Telemetry ingest

```mermaid
flowchart LR
  SRC["Source adapters<br/>MQTT / HTTP push / file tail / SIMULATOR"] --> VAL["Validate and normalize<br/>(Zod, unit conversion)"]
  VAL --> TS[("telemetry table<br/>(simulated flag mandatory)")]
  TS --> RULES["Rule evaluator<br/>(windowed, hysteresis)"]
  RULES --> EVT["Ledger events:<br/>twin.alert.raised / cleared,<br/>twin.state.changed"]
  TS --> SUM["Digest job<br/>twin.reading.summarized"]
```

- Every reading carries `simulated: 0|1`. Entities backed by simulated streams show a `SIMULATED` badge in the UI, and `state_source = 'simulated'` in `p_twin_entities`.
- The built-in **simulator** (deterministic, seeded) generates plausible streams (temperature, power, latency, queue depth) and injectable faults. It is labeled `SIMULATED` everywhere. Real adapters (MQTT, HTTP) are `EXPERIMENTAL` until tested against real devices. MQTT library choice is a Phase-3 spike (not yet validated).
- Rules are evaluated locally on each node over its local telemetry. Alerts are ledger events, and so are visible to all nodes. Duplicate alerts from multiple nodes observing the same stream are deduplicated by a deterministic `alertKey = hash(ruleId, entityId, windowStart)` in the projector.

## 4. Graph analytics

- **Impact analysis**: reverse-reachability over `depends_on` edges from a failed entity, giving the blast radius with path explanations.
- **Criticality**: number of downstream dependents, weighted by entity `criticality` property.
- **Single points of failure**: articulation points in the dependency graph.
- **Runbook binding**: kinds and entities can link to Knowledge Hub articles and workflow definitions.

Graph library: custom adjacency projection in SQLite with recursive CTEs for traversal. No new dependency is needed for v1.

## 5. Simulation and what-if (with TimeMachine)

A **scenario** is an overlay on a *forked projection*: apply overrides (entity failed, link cut, capacity reduced), run the rule engine and impact analysis forward over a synthetic timeline, and report predicted impacts. Scenarios never write to the ledger except an optional `twin.scenario.saved` record. Outputs are labeled `SIMULATED`.

## 6. UI (TwinForge canvas)

React Flow (`@xyflow/react` 12.x) renders the graph, state colors, and live badges. Layout positions are an Automerge document (`twin:<id>:layout`) so concurrent layout edits merge. Editing the graph issues typed commands (not direct DB writes).

## 7. Consistency notes

- Twin definition conflicts (two admins edit one entity concurrently) resolve per-property by linearization order, with the losing edit surfaced in the entity's history panel.
- Retiring an entity referenced by a relationship produces a projector warning, not a rejection. Dangling edges are hidden but retained.
