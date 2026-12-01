# Requirements: TrustVault (identity, ledger, evidence)

## Introduction
Cryptographic trust layer: key custody, device identity, signed immutable event ledger, authorization engine, doc-change envelopes, checkpoints and evidence packs. Architecture: `docs/architecture/02`, `03`, ADR 0003, 0005, 0006, 0007, 0008, 0018. Properties: P-TAMP-*, P-AUTHZ-*, P-IDEM-1, P-REPL-1, P-SYS-2.

## Requirements

### R1 Event format and signing
**User story:** As an auditor, I want every domain fact to be signed and hash-linked so tampering is detectable.
1. WHEN an event is created, THE system SHALL compute `id = SHA-256(JCS(header))`, sign `domainTag || id` with the device key, and persist header, signature and payload hash atomically with the chain head update.
2. THE system SHALL reject headers or payloads containing non-integer numbers, unsafe integers, or unknown top-level fields.
3. IF the process crashes between sequence allocation and persistence, THEN THE system SHALL NOT reuse a sequence number with different content (P-SYS-2).
4. WHEN `verifyEvent` is called on an event with any modified bit in header, signature or present payload, THE system SHALL return failure (P-TAMP-1).

### R2 Chains and equivocation
1. WHEN an event arrives with `seq = head+1` and `prev = head.id`, THE system SHALL accept it as the new head.
2. WHEN `seq` leaves a gap, THE system SHALL buffer the event as `PENDING(chain-gap)`.
3. IF two distinct events share `(device, seq)`, THEN THE system SHALL store both, record equivocation evidence, mark the device `quarantined` and emit `evidence.equivocation.detected` (P-TAMP-3).
4. WHEN an interior event is missing but a successor exists, THE chain verifier SHALL report the gap (P-TAMP-2).

### R3 Identity and enrollment
1. WHEN an admin enrolls a device, THE system SHALL require the SAS comparison step and the pinned root fingerprint, and SHALL append `identity.device.enrolled` signed by an authorized admin with attestation.
2. THE system SHALL NOT trust any device on first use.
3. THE key store SHALL keep private keys non-exportable via API and SHALL never write them to logs.
4. WHEN a device's lease nears expiry and an admin-reachable peer exists, THE system SHALL renew it automatically.

### R4 Authorization
1. THE `AuthCausal` function SHALL depend only on `closure(event)` and SHALL return VALID, INVALID or PENDING (P-AUTHZ-1, P-AUTHZ-7).
2. THE `Suspicion` function SHALL be monotone and order independent (P-AUTHZ-8).
3. IF concurrent grant and revoke exist for a capability, THEN THE evaluator SHALL apply the revoke (P-AUTHZ-3).
4. IF an `approval.granted` is signed by a non-human principal or lacks a valid attestation, THEN THE evaluator SHALL return INVALID (P-AUTHZ-4, P-AUTHZ-9).
5. THE evaluator SHALL compute `T_ref` as specified in ADR 0008 and apply the future-dating quarantine.

### R5 Doc-change envelopes
1. WHEN a local Automerge change is produced, THE system SHALL create a signed envelope including `authDeps`.
2. WHEN a remote change arrives, THE system SHALL verify the envelope and `AuthCausal` before returning it as applicable (P-AUTHZ-5, P-TAMP-5).

### R6 Checkpoints and evidence
1. THE system SHALL emit evidence checkpoints committing to a Merkle root over a causal cut and SHALL produce inclusion proofs verifying iff the event is in the cut (P-TAMP-4).
2. WHEN an evidence pack is requested, THE system SHALL produce a bundle (events, proofs, authority chain, checkpoint signatures) verifiable offline with only the org root fingerprint.
3. `ghost verify` SHALL report integrity results and exit non-zero on any failure.

### R7 Data lifecycle
1. WHEN a shred event is processed, THE system SHALL remove the local payload bytes and keys, mark `payload_state = 'shredded'`, and keep header validity intact.

### R8 Evidence verification interface (added 2026-11-18, ADR 0026)
1. WHEN an evidence package or bundle is verified, THE verifier SHALL independently re-check every hash and signature without a ledger or network and SHALL report each event, file, manifest and checkpoint as `valid`, `invalid`, `unknown-trust` or `revoked-device`.
2. IF no trust anchors are pinned by the verifier, THEN THE overall result SHALL NOT be `valid`.
3. IF a signing device was removed and the event is not provably in the removal's causal past, THEN THE verifier SHALL report `revoked-device`.
4. THE verifier SHALL state that a valid signature does not prove the recorded facts are accurate.

### R9 Content-addressed evidence and manifests
1. THE evidence store SHALL address files by SHA-256 and SHALL refuse to return bytes that do not match their address.
2. WHEN a package is built, THE system SHALL sign a manifest committing to the subject, every file hash and size, every event id and the checkpoint root.

### R10 Encrypted portable bundles
1. THE system SHALL encrypt bundles with authenticated encryption, authenticate the header as associated data, and reject any modified bundle or wrong key with one indistinguishable error.
2. THE system SHALL apply size and KDF-cost limits before parsing or decrypting untrusted bundles, and SHALL refuse bundles for another workspace when the caller names one.

### R11 Chain of custody
1. WHEN custody of a file changes, THE system SHALL record a signed custody step, and THE custody history SHALL flag steps by someone other than the named recipient or after sealing.

### R12 Key lifecycle and revocation
1. WHEN a key is rotated, THE system SHALL require signatures by both keys over a statement bound to workspace, actor and nonce, admit the new key with the same roles, and remove the old key.
2. AFTER a sync, THE system SHALL list events of removed devices that were concurrent with their removal and the aggregates they affected.
3. Keyfiles SHALL be encrypted with authenticated encryption under a passphrase-derived key, and errors SHALL NOT contain key material or passphrases.

### R13 Security alerting
1. THE system SHALL detect revoked-device activity, equivocation, quarantined input, evidence mismatch or loss, custody breaks and checkpoint rollback, and SHALL record each as a signed alert with a deterministic id so independent nodes converge on one alert.
2. Alerts SHALL NOT trigger automatic revocation, deletion or blocking.
