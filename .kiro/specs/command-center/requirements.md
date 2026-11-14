# Requirements: Command Center (operational monitoring UI)

## Introduction
The primary operator interface: fleet and sync health, incidents, twin canvas, workflows and approvals, agents, audit/evidence, time machine, labs. Served by `ghostd`. Architecture: ADR 0014, 0017, `docs/architecture/11`.

## Requirements

### R1 Honest status
1. THE UI SHALL display node lifecycle, connectivity mode, per-peer last sync and lag, unsynced local events, `PENDING` and `SUSPECT` counts at all times in a persistent status bar (AC-SYN-6).
2. Any data that is simulated or experimental SHALL show a visible badge (AC-UX-3). Offline or stale sources SHALL show staleness age.

### R2 Navigation and screens
1. THE UI SHALL provide: Overview, Fleet and Sync, Incidents, TwinForge, Workflows, Approvals, Agents, Knowledge, Audit and Evidence, TimeMachine, Blackout Labs, Settings and Identity.
2. THE UI SHALL be keyboard navigable and meet automated WCAG 2.2 AA checks on core screens (AC-UX-1).

### R3 Approvals
1. EACH approval view SHALL show action, parameters, params hash, risk tier, requester, taint sources and the exact effect description (AC-UX-2).
2. Approving T2+ SHALL require attestation by the user's own device key (never by the hub) and per-action confirmation.

### R4 Audit and evidence
1. THE audit view SHALL show events with verification status (hash, signature, chain, authz) and SHALL allow evidence pack export and offline verification instructions.
2. SUSPECT, quarantined and equivocation records SHALL be reviewable with admin resolution actions.

### R5 Design
1. THE UI SHALL follow a coherent design system (dark theme, ghost/Halloween motifs that do not impair legibility), responsive layout, and clear empty/error/loading states.
2. THE UI SHALL use React 19, Vite 8, accessible component primitives and no `dangerouslySetInnerHTML`. A CSP SHALL be set by the node.

### R6 Security
1. THE UI SHALL not store session tokens in localStorage (memory only, or `sessionStorage` with justification) and SHALL render all user-provided strings as text.
2. XSS corpus tests SHALL pass on every rendered field (ST-WEB-1).

### R7 Real-time
1. THE UI SHALL receive live updates via WebSocket/SSE and reconcile with query data, and SHALL operate with the API unreachable by showing last-known data labeled stale.
