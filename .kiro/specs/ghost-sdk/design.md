# Design: Ghost SDK

## Package
`packages/sdk`: `manifest/`, `builders/`, `host-facade/` (types for the restricted facade), `testing/` (harness using sim), `examples/`.

## Plug-in lifecycle
```mermaid
stateDiagram-v2
  [*] --> Proposed: manifest submitted
  Proposed --> Approved: ext.plugin.installed (admin, T2)
  Approved --> Loaded: host verifies manifest hash, loads worker
  Loaded --> Running
  Running --> Suspended: violation / admin action
  Suspended --> Running: admin resume
  Running --> Unloaded: ext.plugin.removed
```

## Restricted facade
Plug-ins receive a facade object exposing only: `emit(type, payload)` for declared types, `query(readModel)` for declared tables, `tool.register`, `effect.register`, `log`. Calls cross a message boundary to the host, which enforces the manifest and applies schema validation.

## Isolation honesty
`worker_threads` isolate heap and event loop but not OS capabilities. For hostile plug-ins a process-level sandbox is needed (documented future work). Until then, only admin-signed, reviewed plug-ins are installable and the isolation claim stays `EXPERIMENTAL`.

## Testing
Permission matrix tests (declared vs attempted), resource limit tests (CPU/time, message size), example plug-in end-to-end in sim, API compatibility tests.

## Dependencies
needs K-10. Phase 5.
