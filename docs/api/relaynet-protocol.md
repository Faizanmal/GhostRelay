# RelayNet Protocol v1 (design)

Status: ledger sync implemented in `packages/relaynet` with the changes in ADR 0022: SIGMA-style handshake instead of a TLS exporter, sealed frames, `WANT` by event id, and key-code or passphrase bundles (`GRBUNDLE2`). Document sync, blob sync and scope are not implemented. ADR 0010.

## 1. Framing

- Transport provides an ordered reliable duplex (WebSocket binary message, TCP with length prefix, or in-memory).
- Frame: 4-byte big-endian length (max `maxFrame`, default 1 MiB) + UTF-8 JSON object. Binary fields are base64url (no padding).
- Every frame: `{ "t": "<TYPE>", "id": <uint, sender-local>, ...body }`.
- Unknown `t` → `ERROR(unknown-frame)` and ignore. Unknown fields ignored (forward compatibility). Schemas validated with Zod before use.

## 2. Handshake and authentication

```mermaid
sequenceDiagram
  participant I as Initiator
  participant R as Responder
  I->>R: HELLO { v:[1], org, dev, nonceI, caps:["ledger","docs","blobs"], maxFrame }
  R->>I: HELLO { v:1, org, dev, nonceR, caps, maxFrame }
  Note over I,R: transcript = H(helloI || helloR || tlsExporter)
  I->>R: AUTH { sig: Ed25519(domain "ghostrelay/hs/v1" || transcript || "I") }
  R->>I: AUTH { sig: Ed25519(domain "ghostrelay/hs/v1" || transcript || "R") }
  Note over I,R: each side checks peer dev is enrolled and not locally known revoked, same org
  I->>R: HEADS {...}
  R->>I: HEADS {...}
```

On failure: `ERROR(auth-failed)` then close. No information about *why* beyond a coarse code.

## 3. Frame types

| Type | Direction | Body | Notes |
| --- | --- | --- | --- |
| `HELLO` | both | `v`, `org`, `dev`, `nonce`, `caps`, `maxFrame`, `clockWallMs` | `clockWallMs` for skew estimate only |
| `AUTH` | both | `sig` | Over handshake transcript |
| `HEADS` | both | `chains: { [deviceHex]: { seq, head } }`, `scope` | Only chains peer may see. Light nodes get all headers |
| `WANT_EVENTS` | both | `ranges: [{ dev, fromSeq, toSeq }]` (max 64 ranges, max 1024 events total) | |
| `EVENTS` | both | `events: [{ header, sig, attest?, payload? }]` (max 256 or `maxFrame`) | Receiver runs validation pipeline (04 §4.1) |
| `DOC_HEADS` | both | `docs: { [docId]: heads[] }` | Authorized docs only |
| `DOC_SYNC` | both | `docId`, `syncMessage`, `envelopes[]` | See 04 §4.2 |
| `BLOB_WANT` | both | `hashes[]` (max 64) | |
| `BLOB_DATA` | both | `hash`, `offset`, `total`, `chunk` (≤ 256 KiB) | Receiver verifies SHA-256 on completion |
| `NOTIFY` | both | `newHeads` hint | Optional push |
| `ACK` | both | `ackId`, `maxInFlight` | Flow control |
| `PING`/`PONG` | both | `ts` | Keepalive |
| `BYE` | both | `reason` | |
| `ERROR` | both | `code`, `detail?` | Codes: `unknown-frame`, `invalid-frame`, `auth-failed`, `rate-limited`, `invalid-change`, `invalid-event`, `unsupported-version`, `too-large`, `scope-denied` |

## 4. Limits (defaults, configurable, enforced before expensive work)

| Limit | Default |
| --- | --- |
| `maxFrame` | 1 MiB |
| Events per `EVENTS` | 256 |
| Header size | 8 KiB |
| Payload size per event | 256 KiB (larger content uses blobs) |
| `deps` per event | 32 |
| Automerge change size | 1 MiB. Per-doc max 256 MiB (soft warn at 64 MiB) |
| Pending buffer per peer | 10,000 events / 64 MiB |
| Verification budget per peer | 2,000 signature checks/second (leaky bucket) |
| Violations before disconnect | 5 in 60 s |

## 5. Bundle format (sneakernet)

```
magic "GRBUNDLE1" | header JSON { org, sender, createdHlc, entries: [{kind, hash, size}] , nonce } | sig(sender, header) | sealed body
sealed body = XChaCha20-Poly1305(key = X25519(senderEphemeral, recipientDevicePub) -> HKDF, plaintext = concatenated entries)
```

Multi-recipient bundles include per-recipient wrapped keys. Import = same validation pipeline as network frames. Import is idempotent.

## 6. Versioning

Highest common `v` wins. Breaking changes bump `v`. Minor additions use optional fields. Event `schema` versions are independent of protocol version.

## 7. Required tests (acceptance for `relaynet` spec)

Frame fuzzing (random bytes, truncated, oversized), handshake replay, wrong-org peer, revoked peer, rate-limit enforcement, convergence under drop/dup/reorder, partition healing, bundle double-import, scope-denied behavior for light nodes.
