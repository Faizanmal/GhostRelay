# 14 — Design Review: Contradictions and Decisions Register

Review date: 2026-11-14. Method: cross-read all architecture documents against the invariants (00 §1) and the correctness properties (13), looking for statements that cannot all be true. Every contradiction below was found in the first drafts and **fixed in the documents listed**. Status values: `RESOLVED` (document changed), `RESOLVED-WITH-SPIKE` (design fixed, library behavior to be confirmed by a time-boxed spike with a stated fallback), `ACCEPTED-RISK` (documented limitation).

## 1. Contradictions found and resolved

| ID | Contradiction | Resolution | Docs changed | Status |
| --- | --- | --- | --- | --- |
| C-01 | Ledger is "source of truth" but Automerge also stores task text, so which wins for a task? | Field-level authority table (00 §4). Statuses and approvals only in ledger. Prose only in Automerge. Linter rule against authority-bearing field names in Automerge schemas | 00, 02 | RESOLVED |
| C-02 | Event sourcing says "replay rebuilds state", but replay would re-run side effects | Side effects originate only from the outbox with keys. Replay and rewind never create intents (INV-9, P-REPL-2) | 00, 08, 13 | RESOLVED |
| C-03 | Linearization is not prefix-stable (a late event can sort before projected events), yet the first draft had **signed checkpoints over a linearization prefix**, which late events would invalidate | Two checkpoint kinds. Local **projection checkpoints** are positional and disposable. Signed **evidence checkpoints** commit to the Merkle root of the *causal cut* (closure of listed frontier heads), which is stable under late arrivals | 02 §3, 05 §1 | RESOLVED |
| C-04 | INV-6 says authorization is a function of causal past, but Automerge changes are not in the ledger DAG, so they have no causal past | Doc-change envelopes carry `authDeps` (the signer's ledger frontier at signing time). Authorization of a change = `AuthCausal` over `closure(authDeps)` | 04 §4.2, 05 §3, ADR 0005 | RESOLVED |
| C-05 | P-AUTHZ-4 requires human-signed approvals, but a hub signing on behalf of a logged-in user would be signed by the hub's device key | Events carry optional `attest` (a signature by the human principal's own device over the command). T2+ events and all approvals require a valid `attest` or must be natively signed by a device bound to the human. Delegated hub signing is limited to T0/T1 | 01 §6, 03 §6-7, 13 | RESOLVED |
| C-06 | Agent principals have keys, but agents run inside a node process that has its own device key | Agent principal = its own **device identity** (kind `agent`) with own chain, enrolled by an admin, capability-limited. The node's device key is separate | 03 §1 | RESOLVED |
| C-07 | Light nodes hold *scoped subsets*, but per-device chain verification needs contiguous chains | Light nodes sync **all headers** (header + signature, small) and only scoped **payloads** (`payload_state='absent'` is legal). Metadata (type, subject, time) is visible to all org devices (accepted privacy trade-off, with scope-key encryption of payloads as a later hardening) | 04, 05, 12 | RESOLVED |
| C-08 | P-AUTHZ-7 ("verdict independent of ingestion order of closure") conflicts with `SUSPECT`, which depends on **concurrent** events outside the closure | Split verdict. `AuthCausal(e)` ∈ {VALID, INVALID, PENDING} depends only on `closure(e)`. `Suspicion(e, S)` is a monotone flag derived from the whole set S. P-AUTHZ-7 applies to `AuthCausal`. New P-AUTHZ-8 covers suspicion | 03 §3, 13 | RESOLVED |
| C-09 | "Exactly-once effects" desired by workflows but impossible under partition without consensus | Honest guarantees table (08 §4): at-least-once with idempotency key, never auto-retry ambiguous non-idempotent steps, epoch fencing, `duplicate-risk` flags | 08, 12 | RESOLVED |
| C-10 | AGENTS rule 4 says use established libraries for consensus, but INV-5 forbids global consensus | No consensus in v1 (ADR 0004). If a future feature needs one, an established implementation is required. No hand-written consensus anywhere | ADR 0004 | RESOLVED |
| C-11 | JCS canonicalization (RFC 8785) has floating-point serialization corner cases, but payloads may contain measurements | Signed payloads and headers permit only strings, booleans, null, arrays, objects and **safe integers**. Decimals are encoded as scaled integers or strings. Enforced by the schema layer and a property test | ADR 0006 | RESOLVED |
| C-12 | Timers need wall-clock time but INV-8 distrusts clocks | Timer fires only when both local clock and `T_ref` reach `fireAt` (monotone floor). Liveness depends on clocks, safety does not | 08 §3, 12 | RESOLVED |
| C-13 | Future-dated HLC values could be used to dominate tie-breaking in linearization | Future-dating bound relative to `max(local clock, T_ref)` with quarantine (`future-dated`) and later re-evaluation. Influence limited to ordering among *concurrent* events | ADR 0008 | RESOLVED |
| C-14 | `events.authz_status` is mutable (VALID → SUSPECT) while the ledger is append-only | `authz_status` is a derived flag recomputed from the event set (excluded from immutability trigger) and explicitly outside the immutable columns | 05 §1 | RESOLVED |
| C-15 | Executed effects can later be found SUSPECT (revocation arrives after execution) | Cannot be undone. Gate checks SUSPECT at execution time only. Residual risk documented (L-RV-1), mitigated by T2/T3 lease and co-sign requirements | 03, 12 | ACCEPTED-RISK |
| C-16 | Workflow takeover needs an approver, which may be unreachable when the owner dies | Instance stays `Suspended` until a human with capability is reachable. Documented as availability trade-off | 08, 12 | ACCEPTED-RISK |
| C-17 | Phase 1 infrastructure request (Next.js, FastAPI, Postgres/pgvector, Redis, NATS, MQTT, S3) vs Phase 0 design (Node-only, SQLite on nodes, Vite UI). A central Postgres could become a second source of truth (INV-1/INV-4) | Hub tier introduced as derived/ephemeral only. Nodes stay local-first on SQLite. FastAPI never signs or evaluates authority. Tables carry DERIVED comments. Next.js replaces Vite for Command Center | ADR 0019, 00 §4 | RESOLVED |
| C-18 | MinIO was the default S3-compatible choice, but its community edition was archived upstream in 2026 | SeaweedFS (Apache-2.0) for local S3. Code uses only the S3 API | ADR 0019 | RESOLVED |
| C-19 | INV-1 makes the ledger the only authority for identity and authority, but the hub now stores memberships, role bindings and device trust in PostgreSQL and the FastAPI hub signs grants and revocation lists (C-17 said FastAPI never signs) | Account-plane data (users, passwords, sessions, invitations, nonces) is hub-authoritative and is not ledger data. Workspace authority changes are recorded as signed, hash-chained `audit_events` with workspace keys. Until the ledger exists, the hub is the interim authority for workspace membership and device trust. When TrustVault lands, these events are bridged into ledger events and the PostgreSQL tables become projections. Offline grants are short-lived and only cover tier ≤1 permissions | ADR 0020, `docs/security/offline-authorization.md` | ACCEPTED-RISK (bridge UNIMPLEMENTED) |
| C-21 | ADR 0009 and doc 01 define a synchronous `Storage` port with `BEGIN IMMEDIATE`, but the kernel request requires IndexedDB/Dexie, which is async-only and auto-commits a transaction that awaits non-IndexedDB work | Async `Persistence` port. The kernel computes a full batch in memory and commits it in one Dexie `rw` transaction. Signing and verification happen before the transaction. P-SYS-2 is kept by a persisted reservation (key-use guard) completed on open | ADR 0021 | RESOLVED |
| C-22 | ADR 0003/0008 linearize by HLC wall time, but a fast clock lets a device sort its writes last, and the request asks for Lamport timestamps | Envelope carries `lamport = 1 + max(parents)`, checked for equality. Linearization sorts by `(lamport, dev, id)`, which is topological. `wall` is advisory | ADR 0021 §4 | RESOLVED |
| C-23 | Doc 02 §4 resolved concurrent task assignment as "last in linearization order wins", which is LWW, contradicting the requirement of no LWW for operational decisions | Multi-value registers with explicit conflict flags. Safety values resolve conservatively (asset status most restrictive, incident severity highest). Inspection results become `disputed`. Doc 02 §4 rows for tasks are superseded | ADR 0021 §8 | RESOLVED |
| C-24 | Native WebCrypto Ed25519 verifies about 27x faster than noble on the dev machine, but engines are not guaranteed to agree on crafted edge-case signatures, and disagreement would make replicas diverge | Default verifier is noble in strict RFC 8032 mode on every platform. WebCrypto is an opt-in verifier labeled EXPERIMENTAL, for workspaces where all replicas use the same engine | ADR 0021, `codec.ts` | ACCEPTED-RISK (opt-in only) |
| C-25 | The protocol binds handshakes to a TLS exporter, but browsers expose none, and WebRTC, QR and bundles have no TLS | SIGMA-style handshake: ephemeral X25519 keys inside HELLO, Ed25519 signatures over the transcript, HKDF session keys, sealed frames with the transcript as AAD. TLS stays optional transport hardening | ADR 0022 | RESOLVED |
| C-26 | Protocol §5 seals bundles to recipient X25519 keys, but browser device keys are non-extractable WebCrypto Ed25519 and cannot do X25519 | Bundles are sealed with a random key code or a passphrase (scrypt) that travels separately. Recipient-key sealing deferred | ADR 0022 §7 | ACCEPTED-RISK |
| C-27 | Offline verification: Chromium's offline network emulation also blocks WebRTC traffic (measured 2026-11-14: ICE stays `checking`/fails even with raw host candidates), so it cannot prove WebRTC works offline | Bundle and QR paths are verified under offline emulation. WebRTC is verified with emulation lifted, every non-127.0.0.1 request aborted and only host candidates in the SDP. Physical-network offline tests remain open | e2e `relaynet.spec.ts`, capability matrix | ACCEPTED-RISK (test limitation) |
| C-28 | Membership proofs in HELLO are ingested before the peer is authenticated, so an unauthenticated peer can make a replica verify up to 512 events and store quarantine entries | Bounded (512 events, kernel quarantine and pending caps, size limits). Events are verified, never trusted. Handshake rate limiting per address is not implemented | ADR 0022 §3 | ACCEPTED-RISK |
| C-29 | Bug in committed RelayNet code (found 2026-11-14 while adding file sync): sealed frames reused the token codec from `@ghostrelay/trust`, which rejects input above 8192 characters, so any sealed frame above about 6 KiB of plaintext failed authentication. Earlier tests passed only because their batches were small | Bulk base64url codec in RelayNet (`bulk-codec.ts`, strict canonical form, bounded by `maxFrameBytes` before decoding). Regression test fails on the old code (`docs/test-reports/2026-11-14-relaynet-c29-regression-before-fix.txt`) and passes on the new | ADR 0022 amendment, `relaynet` | RESOLVED |
| C-30 | Doc 00 §6 places TrustVault below the kernel (identity, event format, verification, authz), but ADR 0021 implemented those inside the kernel. A new `@ghostrelay/trustvault` package depends on the kernel | As built: the kernel holds envelope, verification and causal authorization; `@ghostrelay/trustvault` is the verification-services layer above it (verified histories, evidence packs, separation of duties). Domain modules depend on kernel ports and TrustVault. Merkle checkpoints, attestation and key custody remain UNIMPLEMENTED | 00 §6, ADR 0023 | RESOLVED |
| C-31 | Evidence files must sync over RelayNet, but domain modules may not import RelayNet (00 §6) | FieldOps defines an `EvidenceStore` port; RelayNet's blob stores satisfy it structurally and the app injects them. RelayNet requests files referenced by `evidence.attached` events without importing FieldOps | ADR 0023 | RESOLVED |
| C-32 | Bug in committed RelayNet code: the kernel's "unsynced" set was never cleared because no code called `markSynced`, so the UI's "local changes" count only grew | Sessions report peer frontiers to the node (`peerHolds`); local events covered by an authenticated peer's frontier are marked shared. A false claim by a member can only hide the marker. The kernel notifies subscribers when the set shrinks | `relaynet` node/session, kernel | RESOLVED |
| C-33 | Live QR scanning needs the camera, but the web app sent `Permissions-Policy: camera=()`, which silently disabled the existing camera code | `camera=(self)`: same-origin only; microphone and geolocation stay denied. Evidence capture via `<input capture>` never needed it | `apps/web/next.config.ts` | RESOLVED |
| C-34 | FieldOps requires field users to update only work orders assigned to them, but causal authorization (ADR 0021) is by role, not by record | Enforced in the FieldOps command layer only and labeled as such in the UI and capability matrix. A modified client can still emit the event; the projection accepts it if the role allows | ADR 0023, fieldops R10.3 | ACCEPTED-RISK |
| C-20 | ADR 0007 ruled out cookies for API authentication, but browser sessions need HttpOnly storage that page scripts cannot read | Web sessions use an HttpOnly SameSite=Lax cookie through the same-origin `/hub` proxy, with a session-bound CSRF header for unsafe methods. Devices keep signature-based request authentication. ADR 0007 amended for the browser case only | ADR 0020 | RESOLVED |

## 2. Critical design decisions: status

| Decision | Status | Where |
| --- | --- | --- |
| Source-of-truth boundaries | Decided | ADR 0002, 00 §4 |
| Ledger structure (per-device chains + causal deps) | Decided | ADR 0003 |
| No distributed consensus | Decided | ADR 0004 |
| Automerge integration with signed envelopes | Decided, library API shape to confirm | ADR 0005, spike S-02 |
| Crypto suite and canonical encoding | Decided | ADR 0006 |
| Identity, enrollment, authorization, revocation | Decided | ADR 0007 |
| Clock policy | Decided | ADR 0008 |
| Storage | Decided | ADR 0009 |
| RelayNet protocol and transports | Decided (framing JSON v1) | ADR 0010 |
| Workflow semantics | Decided | ADR 0011 |
| AI architecture and approval gate | Decided | ADR 0012 |
| Digital twin and telemetry boundary | Decided | ADR 0013 |
| API and UI stack | Decided | ADR 0014 |
| Observability | Decided | ADR 0015 |
| Testing and simulation strategy | Decided | ADR 0016 |
| Light-node key custody | Decided with fallback, spike S-03 | ADR 0017 |
| Data lifecycle / shredding | Decided | ADR 0018 |

## 3. Time-boxed spikes (non-blocking, each with fallback)

Spikes run at the start of the phase that needs them. A failed spike triggers the stated fallback and an ADR amendment, not a silent scope change.

| ID | Question | Time box | Fallback if negative | Phase |
| --- | --- | --- | --- | --- |
| S-01 | `better-sqlite3` 13 prebuilt binaries work on Windows x64 + Node 26 + Linux x64 CI | 1 h | Pin to built-from-source toolchain, or `node:sqlite` behind the same port | 1 |
| S-02 | Automerge 3.5: `decodeSyncMessage`, `decodeChange`, `getChanges`, `applyChanges` allow per-change verification before apply | 2 h | Skip Automerge sync messages. Exchange heads and changes (`getChanges`/`applyChanges`) | 2. **Done 2026-11-14: positive for the change path.** `decodeChange` exposes `hash`, `deps` and `actor`. `applyChanges` buffers changes with missing deps (`getMissingDeps`) and applies them when the deps arrive. The kernel uses per-change envelopes and does not use sync messages |
| S-03 | Ed25519 in WebCrypto with non-extractable keys on target browsers (Chrome, Safari, Firefox current) | 2 h | `@noble/curves` software key in IndexedDB, extractable, with warning label and shorter lease | 3 |
| S-04 | Merkle tree: vetted library vs minimal RFC 6962-style implementation with test vectors | 2 h | Minimal implementation with published test vectors, reviewed twice | 1 |
| S-05 | Expression engine for FlowEngine (CEL-js vs JSON Logic) with step budget | 3 h | JSON Logic subset | 3 |
| S-06 | LAN discovery by mDNS from Node (library validation) | 2 h | Static peers and QR peer exchange only | 2 |
| S-07 | PWA over LAN requires secure context: locally trusted CA workflow on phone and demo laptop | 3 h | Demo light node on localhost laptop browsers, phone via installed CA, or USB bundle for phone | 3 |
| S-08 | `sqlite-vec` 0.1.9 loading under better-sqlite3 on Windows | 1 h | FTS5 only retrieval, brute-force cosine in SQL/JS for small corpora | 4 |
| S-09 | llama.cpp / Ollama OpenAI-compatible API behavior for chat+embeddings on the dev machine | 2 h | Recorded-response fake server for tests, E0 mode in demo | 4 |
| S-10 | Can PGlite (via pytest-pglite) stand in for PostgreSQL when Docker is unavailable: FORCE RLS, `SET LOCAL ROLE`, SECURITY DEFINER functions, pgvector? | 1 h | CI-only database tests | 1. **Done 2026-11-14: positive** on PGlite 17.5. Found later: all client connections share one backend, so the harness uses a single-connection pool without prepared statements. Real PostgreSQL 18 runs in CI only |

## 4. Open decisions requiring the project owner (non-blocking for Phase 1)

| ID | Question | Default if unanswered |
| --- | --- | --- |
| O-1 | Demo hardware (which laptops/phone, OS) | Windows laptop (current dev machine) + one additional laptop or container + phone |
| O-2 | Team composition and eligibility confirmation (country exclusions, max three members) | Assume eligible. Owner must confirm before submission |
| O-3 | Whether to enter bonus categories (blog, social, startup, student) | Plan for Blog and Social. Others only if eligible |
| O-4 | GPU availability for Edge/GhostMind work | Assume none. E1 or recorded-response fake until measured |

## 5. Gate result

All contradictions in section 1 are `RESOLVED` or `ACCEPTED-RISK` with documentation. No critical decision is undecided. Spikes are bounded with fallbacks. **Design gate: PASSED for starting Phase 1, with one documented partial (G0-5: Mermaid syntax not tool-verified; task F-12 closes it).** See `docs/phase-gates/phase-0-design-gate.md` for criteria and evidence. This statement is about the design documents only, and says nothing about implementation correctness.

This review was done by reading the documents against each other. It is not a formal verification. New contradictions found later must be added to section 1 before dependent code merges.
