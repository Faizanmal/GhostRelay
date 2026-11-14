# ADR 0018 — Data lifecycle and crypto-shredding

Status: Accepted (2026-11-14)

## Decision
- Immutable headers remain forever. **Payloads** can be removed (shredded) without breaking hashes or signatures, because headers commit only to `payloadHash`.
- Sensitive payload types are encrypted with per-subject data keys (XChaCha20-Poly1305). Deleting the data key crypto-shreds all copies. A `data.shredded` ledger event (T3) records who, why and the scope.
- Retention policies per event type produce `data.retention.applied` events. Telemetry has a separate retention window.
- Shredding verifies only the local payload bytes and keys. Peers must also process the shred event (best effort, they may have copies. Documented).
- Backups include only the encrypted payloads, so shredded keys render backups unreadable.

## Alternatives
Rewrite history (breaks chain), store no PII in ledger (insufficient alone, still combined as guidance: payloads should minimize PII).

## Consequences
Complexity in key management, a later hardening phase (Phase 6) for per-subject keys. Early phases store payloads unencrypted at the application layer, which must be stated in the capability matrix.
