# ADR 0013 — Digital twin model and telemetry boundary

Status: Accepted (2026-11-14)

## Decision
- Twin structure (kinds, entities, relationships, rules) is ledger-authoritative. Layout/annotations are Automerge documents. Current state is a projection.
- Raw telemetry is stored in a local time-series table and is **not** a ledger fact. Rule evaluation emits ledger events at human-relevant granularity (alerts, state changes, digests).
- Every reading has a `simulated` flag. Simulator is deterministic (seeded) and labeled `SIMULATED` everywhere. Real adapters are `EXPERIMENTAL` until tested on real devices.
- Graph analytics via SQLite recursive CTEs. No graph database.
- What-if scenarios run on forked projections via TimeMachine, never write facts.

## Alternatives
Time-series DB (InfluxDB/Timescale): server dependency. Neo4j: server dependency. Putting telemetry in the ledger: write amplification and signature cost without audit value.

## Consequences
Raw telemetry replay limited by retention. Multiple nodes may observe the same stream, and alerts deduplicate by deterministic key.

## Validation
P-SYS-4, projector determinism tests, simulator seeding tests.
