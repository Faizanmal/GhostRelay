# ADR 0007 — Identity, authorization and revocation

Status: Accepted (2026-11-14)

## Context
Devices operate offline and must be authenticated and authorized without a central server, yet revocation and admin changes must be possible and auditable.

## Decision
- Device identity = Ed25519 key. Root key signs genesis and delegates admins. Admins enroll devices via ledger events after a human-verified short authentication string (no TOFU).
- Authorization = capability-based RBAC with scope attributes, evaluated as a pure function of an event's causal past (`AuthCausal`), plus a monotone `Suspicion` flag for events concurrent with revocations.
- Revocation: deny-overrides for concurrent grant/revoke. Short device leases with automatic renewal. T2/T3 capabilities require lease floor and co-signatures (T3 M-of-N).
- Agents are separate device identities and cannot hold `approve:*`.
- Human approvals and T2+ events carry a human-device `attest` signature. Hubs may delegate-sign only T0/T1.
- Admin removal needs M-of-N admin signatures.
- Local API sessions are opaque short-lived tokens obtained by proving key possession, never cookies.

## Alternatives
- Central identity provider (OIDC): not available offline, rejected as a requirement. Optional federation later.
- X.509 PKI: heavy operationally. We use ledger-recorded certs (leases) instead.
- Macaroons/UCAN: attractive delegation model. UCAN may be revisited. Ledger-resident grants give audit for free.

## Consequences
Delayed revocation remains (L-RV-1). Complexity in authority evaluation, controlled via the executable reference model.

## Validation
P-AUTHZ-1..9. Threat IDs T-S1, T-S5, T-S6, T-E1, T-E2, T-E7.
