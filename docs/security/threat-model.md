# GhostRelay Threat Model

Status: design baseline 2026-11-14. Method: STRIDE per trust boundary, plus abuse cases for AI and distributed-sync-specific threats. Residual risks are explicit. Mitigations marked `PLANNED` are not implemented. Nothing here is a claim that a control exists today. Control status is tracked in `docs/capability-matrix.md` and test status in `docs/test-reports/`.

## 1. Assets

| ID | Asset | Why it matters |
| --- | --- | --- |
| A1 | Org root key and admin keys | Compromise = full authority |
| A2 | Device private keys | Impersonation of a device/principal |
| A3 | Ledger integrity and attribution | Audit and evidence validity |
| A4 | Automerge document integrity | Operational content (runbooks, notes) |
| A5 | Confidential operational data (incidents, twin topology, KB) | Sensitive infrastructure knowledge |
| A6 | Approval and effect pipeline | Prevents unauthorized real-world actions |
| A7 | Model files and prompts | Supply chain and data leakage |
| A8 | Availability of local operation | Core mission during outages |
| A9 | Session tokens and local API | Local privilege |
| A10 | Telemetry truthfulness | Operators act on it |

## 2. Actors

| Actor | Capabilities assumed |
| --- | --- |
| External network attacker | Observe/modify/replay LAN or WAN traffic, run rogue peers, DoS |
| Malicious or compromised enrolled device | Valid key until revoked. Can create validly signed but harmful events, fork its chain, backdate |
| Insider (authorized human) | Legitimate capabilities. May abuse, collude, or be coerced |
| Malicious content author | Plants prompt injection in documents, field reports, telemetry labels |
| Untrusted relay operator | Sees ciphertext and metadata, can drop/reorder/delay |
| Supply-chain attacker | Malicious npm package or model weights |
| Physical attacker | Steals a device, extracts disk contents |

Out of scope: nation-state attacks on cryptographic primitives, hardware side channels, compromised OS kernel with full memory access, malicious root admin colluding with M-of-N admins.

## 3. Trust boundaries and data-flow

```mermaid
flowchart LR
  subgraph TB1["TB1: User / Browser"]
    UI["Command Center / PWA"]
  end
  subgraph TB2["TB2: Node process"]
    API["Local API"]
    K["Kernel + TrustVault"]
    DB[("SQLite + blobs")]
    KS["Key store"]
  end
  subgraph TB3["TB3: Network"]
    P["Peer nodes"]
    R["Relay"]
  end
  subgraph TB4["TB4: Local helper processes"]
    INF["Inference server"]
    GW["Telemetry adapters"]
  end
  subgraph TB5["TB5: External systems"]
    EXT["Email / webhooks / cloud"]
  end
  subgraph TB6["TB6: Supply chain"]
    NPM["npm packages"]
    MOD["Model weights"]
  end
  UI -- "1 HTTPS+session" --> API
  API --> K
  K --> DB
  K --> KS
  K -- "2 sync frames" --> P
  K -- "3 sealed bundles" --> R
  K -- "4 loopback HTTP" --> INF
  GW -- "5 telemetry" --> K
  K -- "6 effects (approved)" --> EXT
  NPM -. build .-> K
  MOD -. load .-> INF
```

## 4. Threat register

Likelihood (L) and Impact (I): H/M/L. Status of mitigation: `PLANNED` (designed, not built) until implemented and tested. Test IDs (`ST-*`) are the verification obligations for the corresponding phase gates.

### 4.1 Spoofing

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-S1 | Rogue device joins org by claiming to be enrolled | M | H | Enrollment needs admin-signed `device.enrolled`, SAS check, pinned root fingerprint, no TOFU. Peer handshake verifies device is enrolled | ST-ID-1 |
| T-S2 | MITM on LAN impersonates a peer | M | H | Mutual authentication with device keys over handshake transcript, channel binding to TLS exporter, TLS 1.3 | ST-NET-1 |
| T-S3 | Replay of an old valid handshake | M | M | Fresh nonces from both sides in transcript, timestamps advisory only | ST-NET-2 |
| T-S4 | Stolen session token reused | M | M | Short-lived opaque tokens, bound to device, loopback default, T2+ requires fresh command signature | ST-API-2 |
| T-S5 | Agent impersonates human approver | M | H | Agents are separate device identities with no `approve:*`. Authz engine rejects (P-AUTHZ-4/9) | ST-AI-1 |
| T-S6 | Hub node forges a human's approval | M | H | `attest` signed by human device. Hub can't produce it (P-AUTHZ-9) | ST-ID-4 |

### 4.2 Tampering

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-T1 | Modify stored events/payloads | M | H | Hash + signature verification on read paths and nightly full verify, DB triggers (defense in depth) | ST-LED-1 (P-TAMP-1) |
| T-T2 | Delete interior events | M | H | Chain linkage and causal deps detect gaps | ST-LED-2 (P-TAMP-2) |
| T-T3 | Fork chain (equivocate) to show different histories to different peers | M | H | Equivocation detection when both seen, device quarantined, evidence record | ST-LED-3 (P-TAMP-3) |
| T-T4 | Modify Automerge changes in transit or storage | M | H | Signed envelopes per change, hash checked (P-TAMP-5) | ST-DOC-1 |
| T-T5 | Inject unauthorized Automerge changes via sync message | H | H | Never apply unless every change has VALID envelope and authority (P-AUTHZ-5) | ST-DOC-2 |
| T-T6 | Tamper with model file | L | H | Signed manifest + SHA-256 verified before load (P-TAMP-6) | ST-AI-4 |
| T-T7 | Malicious dependency alters behavior | M | H | Lockfile, pinned versions, provenance attestations where available (npm trusted publisher attestations observed on key deps), audit in CI, minimal deps in crypto path | ST-SC-1 |
| T-T8 | Tail truncation of a chain by a storage holder | L | M | Cannot fully prevent (L-NP-4). Cross-referenced `deps` and cross-signed checkpoints expose unobserved-by-peers loss after peers saw it | ST-LED-5 |
| T-T9 | Backdated events to bypass lease/revocation | M | M | `T_ref` floor from causal past, future-dating quarantine, SUSPECT marking, audit display of ingest delay | ST-CLK-1 |

### 4.3 Repudiation

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-R1 | User denies approving an action | M | M | Signed approval bound to paramsHash with attest, retained in ledger and evidence pack | ST-EVI-1 |
| T-R2 | Agent action cannot be reconstructed | M | M | `agent.*` events with model digest, prompt hash, tool args hash, output blob | ST-AI-5 |
| T-R3 | Key misuse after theft denied/claimed | L | M | Revocation timeline in ledger, leases, SUSPECT window analysis | ST-ID-5 |

### 4.4 Information disclosure

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-I1 | Stolen device exposes local DB | M | H | At-rest encryption (`PLANNED` Phase 6), key custody (OS keystore), lock state, remote wipe on revocation (best effort) | ST-DATA-1 |
| T-I2 | Sync leaks data to unauthorized org device | M | M | Payload scope enforcement by capability (headers visible to all org devices, documented) | ST-SYNC-3 |
| T-I3 | Relay operator reads content | M | M | Sealed bundles, relay sees ciphertext and metadata only | ST-NET-4 |
| T-I4 | Prompt injection exfiltrates data via agent | H | H | No agent egress, tainted args shown, typed tools, T2 approval for any egress | ST-AI-2 |
| T-I5 | Secrets in logs/traces | M | H | Central redaction, tests scanning logs for key/token patterns | ST-LOG-1 |
| T-I6 | Telemetry/data sent to cloud LLM unnoticed | M | H | Inference port loopback-only by default, non-loopback endpoint config is T2 and ledger-recorded | ST-AI-3 |
| T-I7 | Side-channel via error messages | L | L | Uniform error taxonomy, no stack traces to clients | ST-API-4 |

### 4.5 Denial of service

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-D1 | Peer floods events/pending buffer | H | M | Frame/batch size limits, pending buffer caps with eviction, per-peer rate limiting and violation counters, disconnect | ST-NET-3 |
| T-D2 | Expensive verification amplification (many invalid sigs) | M | M | Cheap checks first (size, hash), verification budget per peer per second | ST-NET-5 |
| T-D3 | Automerge change bombs (huge docs/history) | M | M | Per-doc and per-change size limits, per-device quotas, doc op rate limits | ST-DOC-3 |
| T-D4 | Workflow loops or runaway expressions | M | M | Static analysis, step budgets, bounded counters, instance concurrency limits | ST-WF-1 |
| T-D5 | Inference starvation | M | M | Priority classes, deadlines, per-agent budgets | ST-AI-6 |
| T-D6 | Disk exhaustion | M | H | Quotas, headroom reserved for audit events, Degraded(storage) mode | ST-STO-1 |
| T-D7 | Clock manipulation to break timers | L | M | Timer double-condition (clock and `T_ref`) | ST-CLK-2 |

### 4.6 Elevation of privilege

| ID | Threat | L | I | Mitigation | Test |
| --- | --- | --- | --- | --- | --- |
| T-E1 | Revoked device continues acting during partition | H | H | Leases, T2/T3 co-sign and lease floor, SUSPECT marking after merge, effects blocked for SUSPECT. Residual: effects done before merge (L-RV-1) | ST-ID-3 |
| T-E2 | Concurrent grant/revoke race grants access | M | H | Deny-overrides (P-AUTHZ-3) | ST-ID-2 |
| T-E3 | Plug-in (SDK) escapes declared permissions | M | H | Capability-scoped host API, plug-ins run in worker threads with a restricted facade (`EXPERIMENTAL`), manifest signed by admin to install | ST-SDK-1 |
| T-E4 | SQL injection via API or plugin | M | H | Parameterized queries only, lint rule banning string-built SQL, module-owned tables | ST-API-1 |
| T-E5 | Agent tool abuse (confused deputy) | M | H | Tool tiers, params-hash-bound approvals, taint display, separation of duties | ST-AI-1 |
| T-E6 | Blackout Labs used to damage production | M | H | Labs gated: lab mode flag per node, signed experiment with scope, approval T3 on non-lab nodes, abort and auto-rollback | ST-LAB-1 |
| T-E7 | Admin removal by minority partition | L | H | M-of-N for admin changes | ST-ID-6 |
| T-E8 | Browser XSS leading to key use | M | H | CSP, strict output encoding (React), no `dangerouslySetInnerHTML`, non-extractable keys where supported, per-command user presence for T2+ | ST-WEB-1 |

### 4.7 Distributed-system-specific

| ID | Threat | Mitigation |
| --- | --- | --- |
| T-X1 | Poisoned CRDT state via valid-but-malicious edits from a compromised device | Per-doc ACL, change quotas, history preserved so edits can be reverted by new changes, `SUSPECT` flag on post-revocation edits |
| T-X2 | Sybil: attacker enrolls many devices | Enrollment requires admin signatures. Per-principal device caps |
| T-X3 | Eclipse: node sees only attacker peers | Multiple peer sources, checkpoint cross-signing by diverse peers, UI warning when all peers are same principal |
| T-X4 | Long-range attack with old compromised keys | Leases and revocation events, checkpoints signed by current admins |
| T-X5 | Time-warp isolation: node isolated for long period then reintroduced | Ingest-delay flags, SUSPECT review for events older than policy window |

## 5. Security requirements derived (cross-referenced from specs)

SR-01 No unsigned or unverified event is ever applied. SR-02 No Automerge change applied without VALID envelope. SR-03 T2+ effects need matching VALID approval. SR-04 Private keys never serialized to logs or API. SR-05 All inputs schema-validated at boundaries. SR-06 Rate limits and size limits on all remote inputs. SR-07 Agent runtime has no direct network egress. SR-08 Simulated data always labeled. SR-09 Secrets only via env/keystore. SR-10 Dependencies pinned and audited in CI. Each maps to acceptance criteria in `docs/acceptance-criteria.md`.

## 6. Security testing obligations

| Class | Tools / approach |
| --- | --- |
| Crypto/ledger | PBT bit-flip, gap, fork generators (P-TAMP-*), test vectors for Ed25519/SHA-256 from library suites |
| AuthZ matrix | Generated principal × capability × scope tests against reference evaluator |
| Network | Fuzz frames, oversize, slow-loris, replay, rogue peer simulation |
| API | Schema fuzz (Zod-derived), auth bypass tests, header/CORS checks |
| Web | CSP check, XSS payload corpus in all rendered fields (Playwright) |
| Supply chain | `pnpm audit`, lockfile integrity, license check, provenance review for critical deps |
| Secrets | gitleaks (or equivalent, to be validated in Phase 1) on pre-commit and CI |
| Static analysis | ESLint with security rules, CodeQL or Semgrep (to be selected in Phase 1) |
| AI | Injection corpus run against agent harness with recorded outputs, T2 approval enforcement tests |

## 7. Residual risks (accepted, documented)

R-1 Delayed revocation (L-RV-1). R-2 Stolen device exposes data already synced. R-3 Metadata visible to all org devices. R-4 Non-idempotent external effects can duplicate across partitions with takeover. R-5 Compromised host OS defeats node-level protections. R-6 LLM output is untrusted and variable. R-7 Light-node software keys if WebCrypto Ed25519 is unavailable (S-03 fallback). R-8 PWA over LAN requires local CA trust (S-07).

## 8. Review cadence

Re-review at each phase gate and whenever a new transport, plug-in capability, or external effect type is added. Findings are tracked in `docs/security/findings.md` (created at first finding).
