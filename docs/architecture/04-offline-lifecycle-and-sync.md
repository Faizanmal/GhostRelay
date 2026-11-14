# 04 — Offline-First Execution Lifecycle, Synchronization and Reconciliation

## 1. Node lifecycle state machine

```mermaid
stateDiagram-v2
  [*] --> Uninitialized
  Uninitialized --> Enrolling: ghost enroll / first-run
  Enrolling --> Active: genesis verified, device.activated appended
  Enrolling --> Uninitialized: SAS mismatch / abort
  Active --> Locked: idle timeout / user lock
  Locked --> Active: key unlock
  Active --> Degraded: dependency down (inference, storage near full, clock anomaly)
  Degraded --> Active: dependency restored
  Active --> Quarantined: own chain fork detected / integrity failure
  Quarantined --> Active: admin evidence.review.resolved
  Active --> Revoked: identity.device.revoked observed
  Revoked --> [*]: key wiped
```

## 2. Connectivity mode (orthogonal to lifecycle)

```mermaid
stateDiagram-v2
  [*] --> Isolated
  Isolated --> Syncing: peer reachable and authenticated
  Syncing --> Converged: no missing ranges, no pending
  Converged --> Syncing: new local or remote events
  Syncing --> Partial: some peers unreachable
  Converged --> Partial: peer lost
  Partial --> Syncing: peer regained
  Partial --> Isolated: all peers lost
  Converged --> Isolated: all peers lost
```

Rules that hold in **every** connectivity mode:

- Reads and writes are served from local storage. No operation blocks on the network.
- Every local write is signed and durable (`fsync` via SQLite `synchronous=FULL` for ledger tables) before acknowledging.
- The UI always shows connectivity mode, last sync time per peer, count of unsynced local events, and count of `PENDING` and `SUSPECT` events.
- Operations that *require* network or fresh authority (T2/T3 with lease below threshold, external effects) are queued or refused with an explicit reason, never silently dropped.

## 3. Write path (offline-first)

```mermaid
sequenceDiagram
  participant UI
  participant API as Local API
  participant CB as Command bus
  participant TV as TrustVault
  participant DB as SQLite
  participant PR as Projectors
  participant OB as Outbox
  UI->>API: POST /commands (Zod validated)
  API->>CB: command + principal
  CB->>TV: authorize(command) against local causal view
  TV-->>CB: allow / deny (reason)
  CB->>TV: build event (HLC tick, prev, deps) and sign
  CB->>DB: BEGIN IMMEDIATE; insert event, deps, chain head; COMMIT
  DB-->>CB: durable
  CB-->>API: 202/201 with eventId
  CB->>PR: notify post-commit
  PR->>DB: update read models
  PR->>OB: enqueue effect intents (keyed by eventId + effect index)
```

## 4. Sync sessions

A sync session runs over any authenticated duplex stream. It is **symmetric** (both sides run the same state machine).

```mermaid
stateDiagram-v2
  [*] --> Hello
  Hello --> Authenticated: HELLO/AUTH verified
  Hello --> Closed: version/org mismatch
  Authenticated --> Exchanging: HEADS exchanged
  Exchanging --> Exchanging: EVENTS / DOC_SYNC / BLOB_* frames
  Exchanging --> Idle: nothing missing both ways
  Idle --> Exchanging: local append / remote NOTIFY
  Idle --> Closed: timeout / BYE
  Exchanging --> Closed: protocol violation, rate limit, auth failure
```

Frames (full schema in `docs/api/relaynet-protocol.md`): `HELLO`, `AUTH`, `HEADS`, `WANT_EVENTS`, `EVENTS`, `DOC_HEADS`, `DOC_SYNC`, `BLOB_WANT`, `BLOB_DATA`, `NOTIFY`, `ACK`, `BYE`, `ERROR`.

### 4.1 Ledger reconciliation algorithm

Because each device has its own chain, reconciliation is per-chain range comparison. No set-difference sketch is needed in v1.

```
for each deviceId d in union(localChains, remoteChains) the peer is allowed to see (scope):
  local = (seq_l, head_l), remote = (seq_r, head_r)
  if seq_r > seq_l: request events (seq_l+1 .. seq_r) of d  [WANT_EVENTS]
  if seq_r == seq_l and head_r != head_l: FORK on chain d -> exchange both heads, record equivocation evidence
  if seq_r < seq_l: peer will request from us
```

Receiver validation pipeline per event (stop at first failure; every stage is pure and replayable):

1. Size and schema check (Zod) on header.
2. Hash: recompute `id = SHA-256(JCS(header))`. Must match claimed id.
3. Signature check against the device key in header.
4. Chain linkage: `seq == head.seq + 1` and `prev == head.id`. If a gap, buffer as `PENDING(chain-gap)`. If `seq` already exists with a different id, **equivocation**: store in quarantine with evidence, do not apply.
5. Dependency check: all `deps` present, else `PENDING(missing-dep)` and add to `WANT_EVENTS`.
6. Authorization (section 3 of doc 03). `PENDING`, `INVALID` (store in `quarantine_events` with reason, never applied), `SUSPECT` or `VALID`.
7. Payload check: if payload present, `SHA-256(payload) == payloadHash`. Payload may legitimately be absent (shredded or not yet fetched).
8. Insert atomically with updating chain head. Pending events whose missing deps are now satisfied are re-evaluated in the same transaction (bounded work per transaction).

**Partial replicas (light nodes):** light nodes sync *every* header and signature in the org (so chain contiguity and causal checks work) and only the *payloads* their capabilities allow (`payload_state = 'absent'` is a legal stored state). They never hold a partial chain (design review C-07).

Hard limits (DoS protection): max frame size, max events per batch, max pending buffer per peer (evicts oldest), per-peer rate limit, max header size, max deps count.

### 4.2 Document sync

Per document, peers exchange Automerge sync messages (`generateSyncMessage` / `receiveSyncMessage`) wrapped so that every change inside is accompanied by a signed envelope (ADR 0005):

```
DOC_SYNC { docId, syncMessage: bytes, envelopes: [{changeHash, devicePub, authDeps[], hlc, sig}] }
```

`authDeps` is the signer's ledger frontier at signing time. It gives the change a causal past in the ledger DAG, so `AuthCausal` can be evaluated over `closure(authDeps)` (design review C-04).

Receiver: `decodeSyncMessage` → for each change compute `changeHash` via `decodeChange`, require a matching envelope, verify signature, evaluate authorization (`append:doc.<kind>` for that device with ACL from ledger over `closure(authDeps)`), and only then pass the message to `receiveSyncMessage`. If `authDeps` events are missing locally the message is buffered as `missing-authority` and the missing events are requested. Any invalid change causes the **whole message** to be rejected with `ERROR(invalid-change)` and the peer's reputation counter increments. Fallback if the API shape differs (spike S-02): exchange `getHeads` plus `getChanges`/`applyChanges` with the same envelope check.

### 4.3 Blob sync

Content-addressed pull: `BLOB_WANT {hash[]}` → `BLOB_DATA {hash, chunk offsets}` in 256 KiB chunks. The receiver hashes the assembled blob before accepting. Large models use multi-peer swarming in a later phase (`EXPERIMENTAL`).

### 4.4 Bundle transport (sneakernet)

`ghost export --since <heads>` writes a single file: an envelope header (org id, sender device, created time, signature) plus a sealed (X25519 + XChaCha20-Poly1305) archive containing events, envelopes and blobs. Import runs the same validation pipeline as network sync. A bundle is idempotent to import, and can be imported more than once and from any order.

## 5. Partition and reconnection

```mermaid
sequenceDiagram
  participant A as Site A node
  participant B as Site B node
  Note over A,B: link up, converged
  A-xB: partition begins
  A->>A: appends A1..A5 (VALID in local causal view)
  B->>B: appends B1..B3, admin revokes device D (B2)
  A-xB: link restored
  A->>B: HEADS
  B->>A: HEADS
  A->>B: EVENTS A1..A5
  B->>A: EVENTS B1..B3
  Note over A,B: D's events concurrent with B2 are marked SUSPECT on both sides
  A->>A: projectors rewind to checkpoint, refold in linearization order
  B->>B: same. Both reach identical read-model state hash
```

Convergence criterion: after both sides have exchanged all events, the **state hash of every projection** is equal on both nodes (P-CONV-3). This is a runnable check (`ghost verify --state-hash`) and a test oracle in the simulator.

## 6. Retry, backoff and flow control

- Exponential backoff with jitter per peer (base 1 s, cap 60 s). Reset on success.
- Windowed `EVENTS` batches (default 256 events or 1 MiB), acked.
- Back-pressure: receiver advertises `maxInFlight` in `ACK`.
- Sessions are resumable. A reconnect starts from `HEADS`, not from a session state, so nothing depends on session continuity (idempotency, P-IDEM-2).

## 7. Startup recovery

On boot: open DB (WAL recovery), verify chain heads against `events` (cheap scan of last event per chain), re-verify last K events' signatures (default 1,000), rebuild projections from the latest valid checkpoint, replay the suffix. Full verification (`ghost verify --full`) is available on demand and nightly (if idle). Any failure moves the node to `Quarantined` or `Degraded` with a specific reason.
