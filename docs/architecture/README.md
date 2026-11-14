# Architecture Documents

| # | Document | Topic |
| --- | --- | --- |
| 00 | [Overview](00-overview.md) | Invariants, system context, containers, authority table, dependency rules |
| 01 | [Components](01-components.md) | Repo layout, kernel/TrustVault/RelayNet component views, key interfaces |
| 02 | [State and data boundaries](02-state-and-data-boundaries.md) | Ledger structure, event sourcing, CRDT boundaries, conflict rules |
| 03 | [Identity and authorization](03-identity-and-authorization.md) | Keys, enrollment, authz functions, leases, revocation, approvals |
| 04 | [Offline lifecycle and sync](04-offline-lifecycle-and-sync.md) | State machines, write path, sync/reconciliation, bundles, recovery |
| 05 | [Data model](05-data-model.md) | SQLite schemas |
| 06 | [AI agents](06-ai-agents.md) | GhostMind architecture |
| 07 | [Digital twin](07-digital-twin.md) | TwinForge entity model |
| 08 | [Workflows](08-workflows.md) | FlowEngine semantics |
| 09 | [Edge runtime](09-edge-runtime.md) | Inference supervision, model registry |
| 10 | [Deployment](10-deployment.md) | Topologies, packaging, environments, backup |
| 11 | [Observability and testing](11-observability-testing.md) | Signals, test architecture, sim harness |
| 12 | [Limitations](12-limitations.md) | Partitions, clocks, revocation, dependencies |
| 13 | [Correctness properties](13-correctness-properties.md) | Formal properties and test strategies |
| 14 | [Design review](14-design-review.md) | Contradictions found/resolved, decisions, spikes |

Related: [ADRs](../adr/README.md) · [Threat model](../security/threat-model.md) · [API](../api/README.md) · [Roadmap](../roadmap.md) · [Acceptance criteria](../acceptance-criteria.md) · [Phase gates](../phase-gates/phase-0-design-gate.md)
