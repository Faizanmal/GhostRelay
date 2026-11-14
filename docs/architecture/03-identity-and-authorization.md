# 03 — Device Identity and Authorization

## 1. Principals and keys

| Entity | Key | Notes |
| --- | --- | --- |
| Organization | **Root key** (Ed25519). Held offline by org admins (hardware key or encrypted cold storage). Optionally split with Shamir sharing via an established library in a later phase | Signs only `org.genesis` and root-level delegation events |
| Admin principal | Ed25519, delegated by root | Can enroll devices, define roles, revoke |
| Device | Ed25519 keypair generated on-device. Private key never leaves the device | `DeviceId` = public key. Full nodes keep it in OS keystore or a passphrase-encrypted keyfile (XChaCha20-Poly1305, scrypt/argon2 KDF from `@noble/hashes`). Light nodes use a non-extractable WebCrypto key where supported (spike S-03) |
| Human principal | Bound to one or more devices by `identity.principal.created` and `identity.device.enrolled` | Authenticates to the local API by device-key challenge (CLI/PWA) or a passphrase-unlocked key |
| Agent principal | Its own **device identity** (kind `agent`) with its own key and chain, enrolled by an admin, capability-limited to `propose:*` and `read:*`. Separate from the host node's device key | Cannot hold `approve:*` capabilities (enforced by the authz engine, not just policy) |
| Service principal | Key per integration (gateway, SDK plug-in) | Capabilities scoped to declared manifest |

Cryptographic suite v1: Ed25519 signatures, SHA-256, X25519 + XChaCha20-Poly1305 for sealing, all from audited `@noble/*` packages (ADR 0006). Suite id is carried in every header (`v`) to allow migration.

## 2. Bootstrapping and enrollment

```mermaid
sequenceDiagram
  autonumber
  participant Admin as Admin device
  participant New as New device
  participant Ledger as Ledger (any peer)
  New->>New: generate Ed25519 keypair
  New->>Admin: enrollment request {devicePub, nonce, platform} via QR / NFC / file / LAN
  Admin->>Admin: show short authentication string (SAS) from hash(devicePub, nonce)
  Note over Admin,New: human compares SAS on both screens
  Admin->>Admin: choose principal, role set, scope (site, zones), lease length
  Admin->>Ledger: identity.device.enrolled {devicePub, principal, roles, scope, notAfter}
  Admin->>New: sealed genesis + current authority snapshot + peer list
  New->>New: verify genesis against pinned root fingerprint (entered / scanned)
  New->>Ledger: first event: identity.device.activated (proof of possession)
```

Trust on first use is not allowed. The new device must be given the org root fingerprint out of band (QR or typed) and verifies the genesis event and the chain of delegation up to the enrolling admin.

## 3. Authorization model

Capability-based RBAC with scope attributes.

- **Capability**: `<verb>:<resource-pattern>`, for example `append:task.*`, `approve:workflow.deploy`, `read:twin.*`, `propose:agent.*`.
- **Role**: named set of capabilities, defined by `identity.role.defined` events (versioned).
- **Grant**: `identity.grant.issued {principal|device, role|capability, scope, notBefore, notAfter, grantedBy}`.
- **Scope**: `site`, `zone`, `asset` constraints, matched against event `subject`.
- **Risk tiers** for capabilities: T0 read, T1 low-risk write, T2 consequential, T3 critical. T2 and T3 capabilities have extra rules (below).

### Authorization functions (two parts, design review C-08)

```
AuthCausal(E)      : closure(E) -> VALID | INVALID | PENDING        (depends only on E's causal past)
Suspicion(E, S)    : event set S -> clear | SUSPECT                 (depends on the whole known set; monotone)
```

`closure(E)` is the transitive closure of `prev` and `deps` (and `authDeps` for doc-change envelopes). `AuthCausal` is pure and uses only identity events in that closure.

1. `PENDING`: any identity event needed to evaluate E is not locally present. E is buffered, not applied.
2. `INVALID`: signature or hash wrong, wrong chain linkage, unknown device in the closure, capability missing, grant not in force at `T_ref(E)`, lease expired at `T_ref(E)`, `approval.granted` by a non-human principal, or required `attest` missing/invalid. Stored in `quarantine_events`, never applied.
3. `VALID` otherwise.
4. `SUSPECT` (from `Suspicion`): E is `VALID` causally, but S contains an `identity.*.revoked` event for E's device or grant that is **concurrent** with E (neither is in the other's causal past). E is stored and visible, excluded from side effects, workflow triggers and agent context until an admin issues `evidence.review.resolved`. The flag only moves clear → SUSPECT automatically, and SUSPECT → clear only by the review event, so it is monotone in S.

`T_ref(E) = max(E.hlc.wall, max hlc.wall over causalPast(E))`. This prevents a device from backdating an event to a time before a lease expired, because backdating cannot move `T_ref` below the wall time of events already in its causal past. A device with no recent causal past can still backdate within its own offline window. This residual risk is documented in 12-limitations.md.

### Authority conflicts

- **Deny-overrides**: for concurrent grant/revoke on the same subject and capability, revoke wins.
- **Admin loss**: admin-removal events need M-of-N admin signatures (`identity.admin.removed` carries co-signatures, default M=2 when N>=3).
- **Root rotation**: `org.root.rotated` signed by the old root and the new root.

## 4. Revocation and leases

- Device certificates are **leases** (`notAfter`, default 7 days, configurable per risk tier). Renewal is an `identity.lease.renewed` event, which happens automatically while connected to an admin-reachable peer.
- T2 capabilities require a lease with remaining validity of at least `t2MinLease` (default 24h) at use time, and T3 requires an additional co-signature (M-of-N approvals).
- Revocation (`identity.device.revoked`) propagates with normal sync. During a partition, a revoked device that has not seen the revocation can still create events. These are stored `SUSPECT` after merge if concurrent with the revocation. Honest limitation: **delayed revocation cannot be eliminated without synchronous consensus**. Mitigations are leases, T2/T3 co-signing, and `SUSPECT` quarantine of effects.
- On learning of its own revocation a device wipes its local key and enters `REVOKED` state (best effort. Cannot be guaranteed if the device is compromised).

## 5. Transport authentication

Peers authenticate each other during the RelayNet handshake with signatures by device keys over the handshake transcript (including TLS exporter value for channel binding). The peer must be an enrolled, non-revoked (as far as locally known) device of the same org. Peer authentication gates *which data is exchanged*, never whether data is trusted: every event and doc change is verified independently.

## 6. Local API authentication

- API binds `127.0.0.1` by default. LAN exposure requires explicit config and TLS.
- Sessions: client proves possession of a principal-bound key via signed challenge (nonce + audience + expiry). Server issues an opaque, short-lived (default 15 min) session token stored server-side (not a JWT), bound to the principal and device.
- All mutating endpoints re-run the authorization engine against the principal's capabilities. Session tokens are never accepted for T2/T3 operations without a fresh signature over the specific command (`X-GR-Command-Signature`), which becomes the event's `attest` field (see section 7).
- **Who signs the event** (design review C-05): if the principal's own device is the node creating the event, it signs natively. If a hub node creates an event for a logged-in principal (delegation), the hub signs as its own device with `actor = principal` and this is allowed only for T0/T1 operations under the `delegate:<principal>` capability. T2+ and all approvals require `attest`: a signature by a device bound to the human principal over `(type, payloadHash, subject, nonce, expiresAt)`. The server cannot forge it.
- CSRF: tokens are sent in `Authorization` header only, never cookies. CORS allowlist is empty by default.

## 7. Approval semantics

Approvals are events: `approval.requested {action, params hash, risk, requiredApprovers, expiresAt}` and `approval.granted | approval.denied {requestId, ...}`.

- Approver must hold `approve:<action>` and must be a **human principal** distinct from the requester (separation of duties) for T2 and above. The `approval.granted` event must be natively signed by, or carry a valid `attest` from, a device bound to that human.
- The grant binds to `paramsHash`. Any change to parameters invalidates it.
- Grants expire (`expiresAt`). Effects check validity at execution time against `T_ref`.
- T3 requires M distinct approvers.
