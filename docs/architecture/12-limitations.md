# 12 — Limitations and Honest Failure Modes

These limitations are inherent to the design choices (no consensus, local-first) or to current technology. They must appear in user documentation and must not be hidden by UI.

## 1. Network partitions

| ID | Limitation | Consequence | Mitigation |
| --- | --- | --- | --- |
| L-NP-1 | No strong consistency. By the CAP trade-off, GhostRelay is AP | Two partitions can take conflicting decisions (two people assigned, two resources claimed) | Deterministic merge rules, conflict markers, human resolution UI. Uniqueness-critical operations are modeled as reservations with explicit compensation |
| L-NP-2 | Exactly-once external effects across partitions are impossible | A takeover can duplicate a non-idempotent effect | Owner/epoch, idempotency keys, write-ahead `effect.started`, `duplicate-risk` flags, approval for non-idempotent effects |
| L-NP-3 | Convergence time depends on connectivity and bandwidth | State may be hours or days stale in isolated sites | UI shows staleness per source (last-synced per peer). Sneakernet bundles supported |
| L-NP-4 | Tail truncation of a device chain is not detectable alone | A malicious holder of a device's storage can drop recent events before syncing | Peers' `deps` references and cross-signed checkpoints expose missing events once any peer saw them. Events never observed by any peer cannot be proven missing |
| L-NP-5 | A node that is offline longer than retention can't be incrementally synced from compacted *projection* state, but ledger is never compacted | Initial sync of large ledgers is slow | Bundle import, snapshot + suffix bootstrapping using signed checkpoints (verified by replaying only the suffix, with a full verify option) |
| L-NP-6 | Light nodes hold all headers but only scoped payloads | Metadata (type, subject, time, actor) is visible to every org device. Light nodes may lack payloads of authority events | Headers always complete so chain and causal checks work. Authority payloads are required on every device (non-scopable). Payload scope keys are a later hardening |

## 2. Clock uncertainty

| ID | Limitation | Consequence | Mitigation |
| --- | --- | --- | --- |
| L-CK-1 | Wall clocks can be wrong, jump, or be malicious | Timestamps are not truthful. Event "time" is a claim | HLC for ordering, `T_ref` monotone floor from causal past, future-dating limit (default +5 min, then quarantine `future-dated`), skew estimation per peer displayed in UI |
| L-CK-2 | A device that has been isolated can backdate events within its isolation window | Events appear earlier than they happened | Marked in audit view when `ingested_at - hlc.wall` is large. Lease expiry cannot be backdated below causal-past floor. Forensics use both HLC and ingestion times |
| L-CK-3 | Timers and leases depend on time | Timers may fire late or early relative to real time | Timers need both local clock and `T_ref` conditions. Documented tolerance. No safety property depends on wall-clock accuracy, only liveness and policy windows |
| L-CK-4 | Cert lease expiry with a stale clock | A device with a slow clock believes its lease is valid longer | Validity check uses max(local clock, `T_ref`). A fully isolated device with a stale clock and no recent causal past remains able to act until it syncs. Peers reject its events when `T_ref` shows expiry |
| L-CK-5 | Simulated-time TimeMachine replays do not reproduce real latency | "What happened when" granularity limited to HLC | Labeled in UI |

## 3. Delayed revocation

| ID | Limitation | Consequence | Mitigation |
| --- | --- | --- | --- |
| L-RV-1 | A revoked or stolen device remains trusted by peers who haven't seen the revocation | It can create events that peers accept (VALID in their view) until sync | Short leases, T2/T3 co-signing, `SUSPECT` marking after the fact, effects blocked for SUSPECT, admin review flow. Not solvable without consensus or always-online checks |
| L-RV-2 | A stolen device can read all data it already holds | Confidentiality of already-synced data is lost | Per-scope encryption keys with rotation after revocation (future-secrecy for new data only). Documented. Local DB encryption at rest (SQLCipher-class or file-level AEAD) as a Phase-6 hardening task |
| L-RV-3 | Revocation of an admin during partition | Admin-set conflicts | Deny-overrides, M-of-N for admin removal. A minority partition cannot remove admins |

## 4. Unavailable dependencies

| Dependency | Behavior when unavailable | Honest limit |
| --- | --- | --- |
| Internet / cloud | No effect on core operation. External effects queue or are refused with explicit status | Notifications to external systems are delayed |
| Peers / hubs | Local-only operation, staleness indicators | Cannot see other sites' latest state |
| Inference server | Degradation ladder (06-ai-agents.md). No AI features requiring a model | No fabricated AI output. Rule-based fallbacks only |
| Embedding model | KB falls back to FTS only | Recall lower |
| Sensor / telemetry source | Streams go `stale`, twin state `unknown` | State is never guessed |
| Storage full | Node `Degraded(storage)`. Append still allowed up to a reserved headroom for audit events, then refuses writes with explicit error | Cannot record new facts when truly full |
| Key store locked | Read-only mode (verify and read allowed, no signing) | Field workers must unlock |
| mDNS / LAN multicast blocked | Use static peers or bundles | Discovery manual |
| Browser lacks Ed25519 WebCrypto | Light node falls back to software key in IndexedDB (extractable, less safe) with explicit warning (spike S-03) | Weaker key protection |

## 5. Other design limitations

- **Scale**: designed for tens to low hundreds of nodes and millions of events per org. Not tested beyond what Phase-6 benchmarks show. The per-device chain `deps` list grows with node count (mitigated by checkpoint summarization).
- **Privacy metadata**: peers learn which devices exist and event sizes/timing. Content confidentiality inside the org relies on scope keys (phase-gated).
- **Right-to-erasure**: handled with payload crypto-shredding (ADR 0018). Headers (including types, timestamps, actor) remain.
- **Automerge history growth**: documents retain history. Compaction via `save()` doesn't discard history. Large-document size is a known cost (Phase 6 measures).
- **Automerge authorship**: Automerge 3.5 has an `author` field but no built-in signatures (verified 2026-11-14). GhostRelay's envelopes are therefore required. Upstream signature support (announced as upcoming) may later replace part of this. Keyhive is not adopted (alpha status, separate threat model).
- **LLM variability**: outputs differ run to run. No guarantees about correctness. Human review required for consequential use.
- **Demo data**: telemetry and some failure scenarios are `SIMULATED` and must be labeled.
