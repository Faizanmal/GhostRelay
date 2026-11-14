# Acceptance Criteria (system level)

Status: design. A criterion is `VERIFIED` only with linked evidence in `docs/test-reports/`. Module-level EARS requirements live in `.kiro/specs/<feature>/requirements.md` and trace to these IDs.

Format: `AC-<area>-<n>` · statement · verification method · evidence link (empty until run).

## 1. Ledger and TrustVault
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-LED-1 | Every appended event is hash-linked, signed, and independently verifiable by `ghost verify` | PBT P-TAMP-1/2, E2E CLI | |
| AC-LED-2 | Modifying any stored bit of a header, signature or present payload is detected | P-TAMP-1 | |
| AC-LED-3 | Forked chains are detected and quarantined | P-TAMP-3 | |
| AC-LED-4 | Events from unauthorized, revoked-in-causal-past or lease-expired devices are never applied | P-AUTHZ-1/2 | |
| AC-LED-5 | Replaying the ledger twice yields identical state hashes, and rebuild from scratch equals live state | P-REPL-1/3 | |
| AC-LED-6 | Evidence packs verify offline with only the org root fingerprint | E2E | |
| AC-LED-7 | Append is durable before acknowledgment (crash after ack never loses the event) | crash injection | |

## 2. Identity and authorization
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-ID-1 | A device cannot join without admin-signed enrollment and root fingerprint verification | ST-ID-1 | |
| AC-ID-2 | Concurrent grant/revoke resolves to revoke | P-AUTHZ-3 | |
| AC-ID-3 | Revoked-device events concurrent with the revocation become SUSPECT and trigger no effects | P-AUTHZ-2/8, G2-7 | |
| AC-ID-4 | Agents can never produce a VALID approval | P-AUTHZ-4/9 | |
| AC-ID-5 | T2+ operations without attestation are rejected | P-AUTHZ-9 | |

## 3. Sync and offline
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-SYN-1 | All reads and writes work with all transports failed | P-SYS-1 | |
| AC-SYN-2 | After healing, all nodes have equal event sets, linearization and projection state hashes | P-CONV-1/3/4, sim ≥ 500 seeds | |
| AC-SYN-3 | Redelivery, duplication and reordering of frames or bundles do not change final state | P-IDEM-2/3 | |
| AC-SYN-4 | Invalid or unauthorized Automerge changes are never applied | P-AUTHZ-5 | |
| AC-SYN-5 | A rogue peer cannot crash the node or exceed resource limits | ST-NET-3/5 fuzz | |
| AC-SYN-6 | UI shows connectivity mode, per-peer staleness, unsynced/pending/suspect counts | Playwright | |
| AC-SYN-7 | Sneakernet bundle import works idempotently | G2-6 | |

## 4. FieldOps
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-FO-1 | A field user can create tasks, reports and incident entries fully offline and see them after reconnection on other nodes | Playwright | |
| AC-FO-2 | Concurrent assignment or status conflicts are resolved deterministically and surfaced to users | P-CONV-5, Playwright | |
| AC-FO-3 | Task status/approval data is never stored in an Automerge document | schema-lint test | |
| AC-FO-4 | Attachments are content-addressed and verified on receipt | integration | |

## 5. TwinForge
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-TW-1 | Twin structure changes are signed ledger events and replayable | P-REPL-* | |
| AC-TW-2 | Impact analysis returns correct downstream sets for generated graphs | PBT vs reference BFS | |
| AC-TW-3 | Simulated telemetry/state is always labeled `SIMULATED` in API and UI | P-SYS-4 | |
| AC-TW-4 | Rules with hysteresis don't flap on boundary signals | PBT | |

## 6. FlowEngine
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-WF-1 | Instance state is deterministic from definition and ordered events | P-WF-1 | |
| AC-WF-2 | No T2+ action executes without a matching valid approval | P-WF-3, P-AUTHZ-4 | |
| AC-WF-3 | Crash at any persistence boundary leaves a recoverable, consistent state | P-WF-6 | |
| AC-WF-4 | Replay never executes effects | P-REPL-2 | |
| AC-WF-5 | Stale-epoch results never alter instance state | P-WF-7 | |
| AC-WF-6 | Visual designer rejects invalid graphs with actionable errors | unit + Playwright | |

## 7. GhostMind, Knowledge Hub, Edge Runtime
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-AI-1 | Agents can only propose. Consequential actions require human approval | P-AUTHZ-4 | |
| AC-AI-2 | Prompt-injection corpus does not cause unapproved T2+ effects or egress | ST-AI-2 | |
| AC-AI-3 | Without an inference server, the system degrades with explicit labels and no fabricated outputs | G4-2 | |
| AC-AI-4 | Every agent run records model digest, prompt hash, tool calls | integration | |
| AC-AI-5 | Retrieval answers cite sources or state insufficient context | eval test | |
| AC-AI-6 | Only admin-signed, hash-verified models load | P-TAMP-6 | |
| AC-AI-7 | No quality or latency claims appear in docs/UI unless backed by saved eval/benchmark output | doc audit G6-4 | |

## 8. TimeMachine and Blackout Labs
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-TM-1 | Point-in-time view equals fold over the causal cut | P-REPL-4 | |
| AC-TM-2 | What-if sessions never write to the ledger and are labeled `SIMULATED` | integration | |
| AC-BL-1 | Experiments run only in scope, can be aborted, and restore baseline | ST-LAB-1 | |
| AC-BL-2 | Partition, delay, drop, duplicate, reorder, corrupt and clock-skew faults are injectable and reproducible by seed | sim | |
| AC-BL-3 | Reports are generated from recorded results only | integration | |

## 9. Command Center and UX
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-UX-1 | Core screens meet WCAG 2.2 AA checks available via axe automation, keyboard navigable | Playwright + axe | |
| AC-UX-2 | Every consequential action shows what will happen, params hash, taint sources, and who must approve | Playwright | |
| AC-UX-3 | Capability labels visible wherever data may be simulated or experimental | Playwright | |
| AC-UX-4 | UI works on a phone-size viewport for FieldOps | Playwright viewport tests | |

## 10. Security, observability, quality
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-SEC-1 | Threat model controls for every `ST-*` ID implemented in the phase have passing tests | CI | |
| AC-SEC-2 | No secrets in repo, logs or API responses | secret scan, ST-LOG-1 | |
| AC-SEC-3 | All external inputs validated by schemas and bounded by limits | fuzz | |
| AC-OBS-1 | Required signals exist and are queryable offline | contract test | |
| AC-QA-1 | Every correctness property P-* has at least one passing test | traceability script | |
| AC-QA-2 | Capability matrix matches reality (`REAL` rows have evidence) | audit G6-4 | |

## 11. Submission
| ID | Criterion | Method | Evidence |
| --- | --- | --- | --- |
| AC-SUB-1 | Public GitHub repo, OSI license detected, `.kiro/` present and not ignored | manual + `git check-ignore` | |
| AC-SUB-2 | Clean checkout setup works following README | G6-6 | |
| AC-SUB-3 | Demo video < 3:00, public YouTube, shows real functionality on the target device | manual | |
| AC-SUB-4 | Kiro usage write-up with evidence for specs, steering, hooks, agents, MCP, PBT, powers (only those actually used) | `docs/evidence/kiro-usage.md` | |
