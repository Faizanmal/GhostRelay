# ADR 0021: Ghost Kernel browser runtime (IndexedDB/Dexie, Lamport order, no-LWW conflict policy)

Status: Accepted (2026-11-14). Amends ADR 0003 (ordering), ADR 0008 (clock use in ordering), ADR 0009 (light-node storage), `docs/architecture/02-state-and-data-boundaries.md` §2 and §4.

## Context

The kernel request asks for a browser-first runtime that persists to IndexedDB through Dexie.js. It also asks for an envelope with a Lamport timestamp, Automerge only for collaborative content, and no last-write-wins (LWW) for safety-sensitive decisions. The Phase 0 design assumed a Node full node on SQLite with a synchronous `Storage` port. It ordered events by HLC wall time and resolved concurrent task assignment by "last in linearization order", which is LWW with a marker.

Versions checked on the npm registry on 2026-11-14: `dexie` 4.4.7 (Apache-2.0), `@automerge/automerge` 3.5.0 (MIT), `fake-indexeddb` 6.2.8 (Apache-2.0, test only).

## Decision

1. **Package.** `packages/kernel` (`@ghostrelay/kernel`) holds the envelope, verification, the causal ledger, authorization, projections, the persistence port, the Dexie adapter and the Automerge document service. It depends on `@ghostrelay/trust` only for canonical JSON and base64url, and on `@noble/*` for Ed25519 and SHA-256.
2. **Async persistence port.** `Persistence { load(); commit(batch) }`. The kernel keeps its working state in memory. Every state change is committed as **one atomic batch**: events, pending and quarantine entries, read-model rows, snapshot and local reservations. Dexie runs it as one `rw` transaction across all stores, so the batch commits or aborts as a whole. Signing happens **outside** the transaction (WebCrypto signing is async). Sequence safety (P-SYS-2) comes from a persisted reservation, see 6. A `MemoryPersistence` with the same contract backs fast property tests.
3. **Envelope v1.** The header contains `v, ws, dev, actor, seq, prev, deps, lamport, wall, agg {type,id}, type, schema, payloadDigest`.
   - `id = hex(SHA-256(canonical(header)))`.
   - `sig = Ed25519(dev, "ghostrelay/event/v1\0" || id bytes)`.
   - `payloadDigest = hex(SHA-256(canonical(payload)))`.
   - The header schema is strict: unknown fields are rejected.
   - Canonical form is the repo's `canonicalJson`. It matches RFC 8785 for the permitted value set (strings, booleans, null, safe integers, arrays, objects): keys are sorted by UTF-16 code units and strings are serialized with ECMAScript `JSON.stringify`. A known-answer test uses the RFC 8785 §3.2.3 key-sorting example.
4. **Lamport order (amends ADR 0003, ADR 0008).** `lamport = 1 + max(lamport(prev), lamport(d) for d in deps)`. Verification checks equality, not just "greater than", so a device cannot inflate its timestamp to sort last. Linearization is a sort by `(lamport, dev, id)`. Because lamport strictly increases along every `prev`/`deps` edge, this is a topological order and a pure function of the event set. `wall` (ms) is advisory and used only for display. It plays no part in ordering or validity, so wall-clock skew cannot change the result.
5. **Causal authorization in the ledger.** Workspace authority is held in ledger events: `workspace.created`, `workspace.device.admitted {device, actor, roles}` and `workspace.device.removed`. Trust anchors are configured devices.
   - `AuthCausal(e)` evaluates only `closure(e)`, using per-event vector clocks: `a ∈ closure(e) ⇔ vc(e)[a.dev] ≥ a.seq`. It returns VALID when e's device was admitted in that past and not removed, the actor matches the admitted principal and the roles allow the event type. Otherwise it returns INVALID, and the event is quarantined.
   - `Suspicion` (deny-overrides, monotone, order independent): an event by device d is SUSPECT when some VALID removal of d does not have it in its causal past, or when d equivocated at or before its `seq`.
   - SUSPECT events stay stored but are excluded from projections (P-AUTHZ-2). A removal that arrives late rewinds the projections.
6. **Interrupted local writes.** A local append works in three steps:
   1. Persist a reservation `{header, payload}` (the key-use guard).
   2. Sign.
   3. Commit the event and delete the reservation atomically.

   On open, leftover reservations are completed by signing the same header. The event id is the hash of the header, so the id cannot change. Appends are refused while a reservation cannot be completed. A device therefore never produces two different events for one `seq`.
7. **Projections and snapshots.** Projectors are pure folds over `lin(valid events)` that write only to the tables they own. The kernel keeps snapshots `(position, rolling digest of applied ids, state, state hash)` in memory every N events, and persists the latest one with each commit.
   - An event that sorts before the current position rewinds to the latest snapshot before it and refolds.
   - On open, a snapshot is used only when its rolling digest equals the digest recomputed from the stored event set. Otherwise the projections are rebuilt from scratch.
   - Read models are written in the same commit, and a `rmHash` meta row lets recovery detect drift.
8. **Conflict policy without LWW.**
   - Single-valued fields use **multi-value registers** (MVR). Writes that are causally concurrent are all kept, and the field reports `conflict` until a later write that has every candidate in its causal past resolves it.
   - Safety-sensitive values resolve to the **most restrictive** candidate while the conflict is open:
     - asset operational status: `out_of_service > degraded > operational`
     - incident severity: highest wins
     - inspection result: concurrent different results become `disputed` and block close-out
   - State machines check the event's declared `from` against the projected state. A mismatch is recorded as `rejected_transition` and is never applied silently.
   - Findings, incident timeline entries and checklist completions are grow-only sets.
9. **Automerge boundary.** Automerge holds only free-text collaborative content (incident notes, task descriptions, inspection notes). Statuses, assignments, results and severity are never stored in documents. Every change travels in an envelope `{docId, change, changeHash, dev, authDeps, sig}`.
   - The signature covers `"ghostrelay/docchange/v1\0" || canonical({authDeps, changeHash, dev, docId, v:1})`. This refines ADR 0005: canonical JSON removes the ambiguity of concatenating variable-length fields.
   - A change is applied only after its envelope verifies and the device is authorized at the causal cut `closure(authDeps)`. Otherwise it waits as pending (missing authority) or is rejected.
10. **Storage ownership.** Each IndexedDB store has exactly one owner. The kernel ledger owns events, pending, quarantine, equivocations, reservations and meta. Each projector owns its `rm_*` stores. The document service owns `doc_changes`. Commits are checked against the ownership map and are refused when a writer touches a store it does not own.

## Alternatives considered

- **HLC wall-time order (ADR 0003 as written).** A device with a fast clock sorts its writes later, which biases every order-based rule. Lamport derived from deps cannot be biased this way.
- **SQLite WASM (OPFS) in the browser.** It adds a WASM build and needs COOP/COEP headers for OPFS sync access. Dexie is mature and the request named it.
- **Automerge for whole aggregates.** This would place statuses and assignments under Automerge's per-key LWW, which breaks the no-LWW requirement and INV-1.
- **LWW with conflict marker (old 02 §4).** It still applies one write silently. MVR keeps both and makes the conflict explicit.

## Consequences

- The kernel holds the full event set in memory. Measured memory and timings are in `docs/test-reports/2026-11-14-kernel-bench.md`. Paging headers out of memory is future work.
- Dexie transactions must not await non-IndexedDB work, so all signing and verification happen before a commit starts.
- Clearing suspicion through `evidence.review.resolved`, payload shredding, sync transport (RelayNet) and the Node SQLite adapter are not part of this decision. They stay UNIMPLEMENTED.

## Validation

Property tests: P-CONV-1/3, P-IDEM-1, P-TAMP-1/3, P-REPL-1/3/5, P-AUTHZ-2/3/7. Partition simulation. Crash recovery around reservations and aborted commits. Persistence contract tests run on both memory and Dexie (fake-indexeddb). Benchmarks record hardware and raw numbers.
