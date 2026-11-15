# Offline Authorization Grants and Revocation Semantics

Status: implemented in `services/api/src/ghostrelay_api/identity/grants.py` (issuer + reference verifier) and `packages/trust` (TypeScript verifier for nodes and browsers). ADR 0020.

## 1. What a grant is

An offline authorization grant is a signed statement by a workspace that one **trusted device** of one **active member** may exercise a listed set of **offline-eligible** permissions until an expiry time, without contacting the hub.

```
grv1.<base64url(canonical JSON payload)>.<base64url(Ed25519 signature)>
signature = Ed25519(workspace key, "ghostrelay/grant/v1\0" || payload bytes)
```

| Field | Meaning |
| --- | --- |
| `v` | Format version, `1` |
| `typ` | `"offline-grant"` |
| `jti` | Grant id (UUID) |
| `iss` | Workspace id. Verifiers must pin the workspace they expect |
| `kid` | Workspace signing key id |
| `sub` | User id |
| `dev` | Device id |
| `dpk` | Device public key (base64url, 32 bytes). Binds the grant to a key, so a stolen grant without the private key is useless |
| `caps` | Sorted permission strings. `perm` = workspace-wide, `perm@<resourceId>` = resource-scoped (resource and its descendants) |
| `iat`, `nbf`, `exp` | Unix seconds. `nbf = iat`, `exp - iat <= ttl` |
| `rev` | Revocation epoch known to the issuer at issue time |

Canonical JSON: keys sorted, no whitespace, strings, integers, booleans and arrays only (ADR 0006). Python (`json.dumps(sort_keys=True, separators=(",", ":"))`) and TypeScript produce byte-identical payloads for this shape. A cross-language test vector checks this (`packages/trust/test-vectors/grant-v1.json`).

## 2. What can be granted offline

Only permissions marked `offline_eligible` in the permission catalog. These are tier T0/T1 (read, draft, field work, replication). Tier T2/T3 permissions (`members:*` management, `devices:approve`, `devices:manage`, `workspace:manage`, `approvals:grant`) are **never** placed in an offline grant. Consequential actions require online, attested human approval (ADR 0012).

The granted set is the intersection of (a) permissions requested by the device (default: all eligible), (b) the member's effective permissions at issue time, and (c) the offline-eligible catalog. Resource-scoped bindings produce `perm@resource` entries.

## 3. Expiration

| Setting | Default | Bounds | Where |
| --- | --- | --- | --- |
| Workspace offline grant TTL (`offline_grant_ttl_seconds`) | 24 h | 5 min .. 7 days | Workspace settings (requires `workspace:manage`) |
| Requested TTL | workspace TTL | `<= workspace TTL` | Device request |
| Verifier clock skew tolerance | 300 s | configurable | Verifier |

A verifier rejects a grant when `now + skew < nbf` or `now - skew >= exp`. There is no refresh token: a device obtains a new grant when it can reach the hub. A device that stays offline past `exp` loses offline authority. This is the intended upper bound on the damage of an undetected compromise.

## 4. Revocation

Revocation sources:
- grant revoked explicitly (`authorization_grants.revoked_at`)
- device suspended or revoked (all its grants are revoked in the same transaction)
- membership suspended or removed (all its devices' grants are revoked)

The hub publishes a **signed revocation list**:
```
rlv1.<base64url(canonical payload)>.<base64url(sig)>     sig over "ghostrelay/revocations/v1\0" || payload
payload = { v, typ: "revocation-list", iss, kid, epoch, iat, grants: [jti...], devices: [deviceId...] }
```
`epoch` increases with every revocation. Lists only include grants that have not yet expired, so the list stays bounded by issuance rate × max TTL. Verifiers keep the highest-epoch list they have verified and reject any grant or device that appears in it. A list with a lower epoch never replaces a higher one (rollback protection).

## 5. Behavior during network partitions (honest statement)

| Situation | What happens | Why |
| --- | --- | --- |
| Device revoked on the hub. Peer verifying offline has **not** received the new revocation list | Peer **accepts** the grant until `exp` | No mechanism can propagate information across a partition. This is limitation L-RV-1. The TTL is the bound |
| Peer has received a revocation list (directly from the hub, or relayed by any device, since lists are signed and can travel via sync or bundles) | Peer rejects the grant immediately | Lists are verifiable offline and relay-safe |
| Revoked device tries to fetch a new grant | Hub refuses (device status is checked online) | |
| Revoked device keeps acting offline with an unexpired grant | Actions are accepted by uninformed peers, recorded, and become `SUSPECT` once the revocation is merged (docs/architecture/03 §3). Effects of SUSPECT events are blocked (INV-9, P-AUTHZ-2) | Detect and contain after the fact |
| Device clock wrong | Verifier uses its own clock with `skew` tolerance. The grant's `iat` and `exp` come from the hub clock | Issuer and verifier clocks are independent. Large skew on the verifier side shortens or extends acceptance by the skew |
| Workspace key rotated | Old `kid` remains valid for grants issued before rotation until they expire. Verifiers need the key set (`GET /v1/workspaces/{id}/keys`), which is cached with the grant | |

Operational guidance: use a short TTL (hours) for high-risk workspaces. Distribute revocation lists through every sync channel. Revoke the device **and** rotate any secrets it held.

## 6. Device-signed requests (online)

Devices authenticate to the hub with Ed25519 signatures over:
```
"ghostrelay/req/v1" \n METHOD \n PATH?QUERY \n sha256hex(body) \n timestamp \n nonce \n deviceId
```
Headers: `X-GR-Device`, `X-GR-Timestamp` (unix seconds), `X-GR-Nonce` (16–64 base64url chars), `X-GR-Signature` (base64url). The hub rejects:
- unknown, pending, suspended or revoked devices, and devices whose membership is not active
- timestamps outside ±300 s
- a nonce already seen for that device (stored until the timestamp window passes, so replays inside the window fail and replays after it fail on the timestamp)
- signatures that do not verify against an active device key (any change to method, path, body, timestamp or nonce invalidates it)
