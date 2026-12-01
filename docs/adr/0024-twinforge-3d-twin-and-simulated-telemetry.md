# ADR 0024 — TwinForge: 3D twin, entity schema, deterministic simulated telemetry over MQTT

Status: Accepted (2026-11-15). Refines ADR 0013.

## Decision
1. **Entity schema.** Entities are ledger events (`twin.entity.*`) with kind (versioned catalog in code, 26 kinds), integer positions in millimetres, rotation in degrees, model key, criticality, typed props, streams (metric and delivering device) and an optional link to a FieldOps asset record. Relationships: `depends_on`, `powered_by`, `feeds`, `monitors`, `located_in`, `backs_up`, `connected_to`. Per-property last-writer-by-linearization with the overridden value kept in history.
2. **Telemetry** stays out of the ledger (ADR 0013): validated readings (`simulated` mandatory, milli-unit integers) in a local store (Dexie in browsers). Alerts, assertions, proposals and simulator configuration are ledger events.
3. **Simulator.** Pure function of (seed, stream, tick, scenario schedule, model). Noise from SHA-256 counters (no generator state; no custom PRNG), piecewise-linear waveforms (no transcendental functions, so engines agree bit for bit). Scenario schedules are ledger events, so every node regenerates identical history, which also backs history views beyond retention.
4. **Detection.** Threshold rules with separate raise/clear levels and hold times; EWMA spike and CUSUM drift detectors; staleness against T_ref → `unknown` state, never a guess. `alertKey = sha256(rule|entity|windowStart)` deduplicates across nodes.
5. **Proposals.** A critical alert open for 20 s on a high/critical entity that is not downstream of another failure proposes a maintenance work order. Only an operator's `twin.trigger.decided` approves; the web app's keyed outbox creates the FieldOps work order (`wo-<triggerId>`) and records `twin.trigger.executed`.
6. **MQTT.** MQTT.js 5.16.1 client (Node TCP, browser WebSocket); development broker aedes 1.2.0 bound to loopback without authentication (refuses other hosts). Topic `gr/v1/sim/<simId>/<entity>/<metric>`; payloads must carry `simulated: true`; topic and stream must match.
7. **3D.** three 0.187.0, @react-three/fiber 9.8.2, @react-three/drei 10.7.9: one `InstancedMesh` per model primitive, demand rendering, raycast selection by instance id, `DataTexture` heatmap (IDW), 2D SVG plan as fallback and alternative.
8. **Assets.** Original procedural models generated and optimized by `packages/twin-assets` (glTF-Transform 4.5.1, meshoptimizer 1.3.0), reproducibility-checked, registered in `docs/assets/licenses.md`. Blender is not used (not installed); see blockers.

## Versions
npm registry, 2026-11-14/15: three 0.187.0, @types/three 0.187.0, @react-three/fiber 9.8.2 (peer react <19.4), @react-three/drei 10.7.9, mqtt 5.16.1, aedes 1.2.0, @gltf-transform/* 4.5.1, meshoptimizer 1.3.0 — all MIT. aedes 1.x API (`Aedes.createBroker`, `aedes.handle`) from the project's README and docs/Examples.md.

## Consequences
- Layout positions are ledger events, not an Automerge document as ADR 0013 planned (C-35).
- The Compose Mosquitto service has no WebSocket listener, so browsers use the dev broker (C-36).
- Nothing in TwinForge implies a connection to real machinery; real adapters stay UNIMPLEMENTED.
