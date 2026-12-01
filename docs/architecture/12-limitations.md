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

## 6. TrustVault security limitations (2026-11-18, ADR 0026)

| ID | Limitation | Consequence | Mitigation / plan |
| --- | --- | --- | --- |
| L-TV-1 | Signatures prove which key signed which bytes, not that the content is true | A `valid` evidence package can describe events that never happened | UI, CLI and reports state this on every result. Corroborate with independent sources |
| L-TV-2 | Local storage is not immutable. A node holder can delete or edit its own IndexedDB, files or keyfiles | Local logs can be destroyed. Edits are detectable (hash chains, checkpoints); deletion is detectable only by someone holding an earlier checkpoint or copy | Exchange checkpoints with peers. Keep exported bundles in more than one place |
| L-TV-3 | Browser keys are not hardware-backed. Non-extractable WebCrypto keys can be used by any code running in the origin; the fallback is a software seed | XSS or a malicious extension can sign as the user | CSP, no `dangerouslySetInnerHTML`, T2+ user presence (ADR 0017). Hardware custody recommended (`docs/blockers.md`) |
| L-TV-4 | Keyfiles are as strong as their passphrase (minimum 12 characters, scrypt N = 2^17) | Stolen keyfiles with weak passphrases can be brute-forced offline | Long passphrases or hardware keys. No escrow, so a forgotten passphrase loses the key |
| L-TV-5 | The offline verifier checks attribution and integrity, not role permissions (AuthCausal), and admission order is not checked against each event's causal past | A package could show an event by an admitted device that the ledger would have rejected for its role | The ledger enforces AuthCausal at ingest; verify against a ledger for authorization questions |
| L-TV-6 | Freshness: a package is checked against its own checkpoint. Without a trusted later checkpoint a verifier cannot tell that newer events (for example, a revocation) exist | An old but valid package can be presented as current | Pin a recent checkpoint; `checkpointConsistency` and the `checkpoint-rollback` alert cover nodes that keep one |
| L-TV-7 | Trust anchors cannot be rotated or removed | A lost or compromised anchor key cannot be recovered within the workspace | New workspace and re-pinning (`docs/security/key-lifecycle.md`) |
| L-TV-8 | Revocation reaches peers only when they sync (L-RV-1) | A removed device stays trusted by unsynced peers | SUSPECT marking, reconciliation report and alerts after merge |
| L-TV-9 | Encrypted bundle headers are not confidential | Workspace id and KDF parameters are visible to anyone holding the file | Do not put sensitive data in workspace ids |
| L-TV-10 | JavaScript cannot reliably erase secrets from memory | Seeds and derived keys may remain in heap copies until collected | Buffers TrustVault owns are zeroed after use. OS-level protection is out of scope (threat model §2) |
| L-TV-11 | The browser verifier runs scrypt and verification on the main thread | Large bundles freeze the tab while checking | Move to a Web Worker (not implemented) |
| L-TV-12 | Custody history is what people recorded | Physical handling cannot be proven by signatures | Custody breaks are flagged; physical seals and photos remain necessary |

## 7. GhostMind limitations (2026-11-19, ADR 0027)

| ID | Limitation | Consequence | Mitigation / plan |
| --- | --- | --- | --- |
| L-GM-1 | Only references are checked, not the prose of a claim | A model can cite a real record and still misstate it | The UI puts each cited record next to the claim; claims are labeled observation, hypothesis, recommendation or uncertainty |
| L-GM-2 | No real model has been evaluated. All tests use scripted test doubles | No accuracy, latency or quality claim can be made for any model | Evaluation set with recorded raw outputs (spec GM-12) on hardware that can run a model (`docs/blockers.md`) |
| L-GM-3 | Injection heuristics are English-language patterns | Some manipulation attempts are not flagged | No decision depends on them: tool permissions, action kinds, Guardian rules and human approval are deterministic |
| L-GM-4 | A model can propose a misleading but permitted action (e.g. a work order with a wrong description) | A person could approve it | Guardian, taint display, and the cited records shown at approval; approval stays a human judgement |
| L-GM-5 | Cloud providers receive the run context (record titles, notes, telemetry summaries) when the policy allows them | Operational data leaves the node | Off by default; enabling is a signed manager decision; URL must be HTTPS. No per-field redaction yet |
| L-GM-6 | `@langchain/core` includes `langsmith`, which sends traces if `LANGSMITH_TRACING` is set in a Node host's environment | Unintended egress on a misconfigured Node host | Browsers have no such environment; the no-egress test runs with it unset. A Node host must not set it (UNIMPLEMENTED: an explicit guard) |
| L-GM-7 | API keys in the browser host are stored in localStorage | XSS or a malicious extension can read them | Prefer local or edge models; keys are never synced, signed or checkpointed. A Node host reading keys from the environment is UNIMPLEMENTED |
| L-GM-8 | The browser agent starts when the GhostMind page is opened on a device where it is enabled, and stops when that tab closes (it keeps running across in-app navigation) | Requested runs wait until such a page is open | Runs resume from checkpoints; a Node host is UNIMPLEMENTED |
| L-GM-9 | Forecaster risk is a heuristic, not a calibrated probability | Scores can mislead if read as probabilities | The method is stated in every estimate and in the UI |
| L-GM-10 | Every GhostMind host in a workspace shares the actor `ghostmind` | Run records do not say which host's agent produced them, beyond the device key | Device key is in every signed event; per-host labels are set at admission |

## 8. Knowledge Hub limitations (2026-11-19, ADR 0028)

| ID | Limitation | Consequence | Mitigation / plan |
| --- | --- | --- | --- |
| L-KH-1 | No OCR; PDF extraction is text-only | Scanned documents fail with `no_text` | Typed error shown in the library |
| L-KH-2 | Default embedding (`hashing-v1`) and reranker (`heuristic-v1`) are lexical | Paraphrases with no shared words are missed and the system abstains (the five paraphrase questions) | Reported as `semantic: false`; a real model plugs in through the OpenAI-compatible provider (benefit not measured, KH-16) |
| L-KH-3 | Upload bytes are stored in PostgreSQL, capped at 5 MB | Large manuals are refused | Split files or add object-store streaming |
| L-KH-4 | Injection heuristics are English patterns | Other languages are not flagged | Safety comes from structure, not heuristics |
| L-KH-5 | A cloud embedding or answer provider receives document text | Data leaves the organization | Off by default; explicit operator opt-in |
| L-KH-6 | Downloaded collections cannot be revoked remotely; the first key is pinned on trust | A removed user keeps a copy until it expires | Expiry equals the offline-grant TTL; re-verify on every load; user can re-pin |
| L-KH-7 | The evaluation set is small, synthetic, written by the same author as the questions | Numbers measure regressions, not general quality | Dataset README |
| L-KH-8 | Tests run on PostgreSQL 17.5 (PGlite), not PostgreSQL 18 | Planner, HNSW recall and concurrency not measured | `docs/blockers.md` |
