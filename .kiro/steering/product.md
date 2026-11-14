# GhostRelay Product Context

GhostRelay — Autonomous Resilience OS. A production-oriented, local-first distributed operational intelligence platform for Kiroween 2026 (Frankenstein: stitching together seemingly incompatible technologies into one coherent system).

## Mission
Enable organizations to operate, collaborate, automate, investigate and recover during internet outages, cloud failures and infrastructure disruptions.

## Modules and boundaries
- **Ghost Kernel**: distributed local-first runtime; owns node identity, storage, module lifecycle.
- **RelayNet**: transport-independent sync (LAN, mesh, sneakernet/file, intermittent WAN). Transports are plug-ins behind one interface.
- **GhostMind**: multi-agent intelligence. Agents propose; humans approve consequential actions.
- **TwinForge**: interactive digital twins of assets and systems.
- **FlowEngine**: visual autonomous workflows with approval steps.
- **TrustVault**: keys, signatures, evidence chain, audit log.
- **TimeMachine**: historical replay and what-if simulation from the event log.
- **Blackout Labs**: controlled chaos and resilience tests; must be scoped and reversible.
- **Command Center**: operational monitoring UI.
- **Knowledge Hub**: organizational RAG, runs locally.
- **FieldOps**: everyday field operations (tasks, reports, checklists, incidents) usable offline.
- **Edge Runtime**: local compute and inference.
- **Ghost SDK**: public extension API.

## Design principles
- Offline is the normal case, connectivity is an optimization.
- Every state change is an auditable, signed event.
- AI is advisory by default; consequential actions need human approval.
- Honest status: real vs simulated vs experimental vs unimplemented (see `docs/capability-matrix.md`).
- Complete product experience, not a technical proof of concept (judging criterion: Design).

## Judging criteria to design toward
Potential Impact, Technological Implementation (depth of Kiro use), Design, Innovation, Presentation.
