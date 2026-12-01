# TrustVault cryptographic specification (v1)

Normative for `packages/trustvault` and any independent verifier. Implementation: `packages/trustvault/src/*`. Decision record: ADR 0026. Ledger envelope rules: ADR 0021 §3 and `packages/kernel/src/envelope.ts`.

## 1. Algorithms

| Purpose | Algorithm | Library |
| --- | --- | --- |
| Signatures | Ed25519 (RFC 8032), strict verification: canonical encodings only (`zip215: false`) | `@noble/curves` 2.4.0 |
| Hashes, content addresses, ids | SHA-256, lowercase hex | `@noble/hashes` 2.4.0 |
| Merkle tree | RFC 6962 §2.1 tree hash and audit paths, RFC 9162 §2.1.3.2 verification | SHA-256 from `@noble/hashes` |
| Authenticated encryption | XChaCha20-Poly1305, 24-byte random nonce, 16-byte tag | `@noble/ciphers` 2.4.0 |
| Passphrase key derivation | scrypt, 16-byte random salt, 32-byte output. Default N = 2^17, r = 8, p = 1. Accepted from untrusted headers: logN 14..20, r 1..8, p = 1. Passphrase NFKC-normalized, at least 12 characters | `@noble/hashes` |
| Recipient key agreement | X25519 ephemeral-static; key = HKDF-SHA256(shared, salt = ephemeral ‖ recipient, info = `ghostrelay/evidence-bundle/v1`, 32 bytes). All-zero shared secrets rejected | `@noble/curves`, `@noble/hashes` |

## 2. Canonical serialization

Every signed or hashed structure is serialized with RFC 8785 (JCS) restricted to null, booleans, safe integers, strings, arrays and objects. Floats, `NaN`, `-0` and integers beyond ±(2^53 − 1) are rejected before signing. Keys are sorted by UTF-16 code units; no whitespace. Byte strings inside JSON are base64url without padding, and decoders reject non-canonical encodings.

## 3. Identifiers and domain tags

- **Key id (`kid`)**: base64url of the raw 32-byte Ed25519 public key (43 characters). Equal to the kernel device id.
- **Fingerprint (display)**: first 16 bytes of SHA-256(public key), hex, 8 groups of 4. Used for out-of-band comparison when pinning anchors. Not used in signed data.
- **Event id**: SHA-256(canonical(header)) (ADR 0021).
- **Manifest id**: SHA-256(canonical(manifest without `manifestId` and `sig`)).
- **Content address**: SHA-256(file bytes).
- **Alert id**: `al-` + first 32 hex of SHA-256(`kind` ‖ "\n" ‖ `subject`).

| Signed object | Message signed |
| --- | --- |
| Ledger event | `ghostrelay/event/v1\0` ‖ raw id (32 bytes) |
| Evidence manifest | `ghostrelay/evidence-manifest/v1\0` ‖ raw manifest id |
| Audit checkpoint | `ghostrelay/audit-checkpoint/v1\0` ‖ canonical(checkpoint without `sig`) |
| Key rotation statement | `ghostrelay/key-rotation/v1\0` ‖ canonical({ws, oldDevice, newDevice, actor, nonce}) |
| Legacy evidence pack (ADR 0023) | `ghostrelay/evidence-pack/v1\0` ‖ canonical(pack without `sig`) |

## 4. Formats

- **Checkpoint** `{v:1, typ:"audit-checkpoint", ws, size, root, frontier:{kid:{seq,id}}, createdBy, createdAt, sig}`. The cut is, for each frontier device, its chain from the head back to seq 1 through `prev`. `root` = MTH over the cut's raw ids sorted ascending.
- **Manifest** `{v:1, typ:"evidence-manifest", ws, subject, createdBy:{dev,actor}, createdAt, anchors, items:[{sha256,size,mime,name}], events:[sorted ids], eventsRoot, checkpoint:{root,size}|null, manifestId, sig}`.
- **Package** `{v:1, typ:"evidence-package", manifest, events, checkpoint|null, proofs:{eventId:{index,size,path}}}`.
- **Bundle** `{v:1, typ:"evidence-bundle", ws, aead:"XChaCha20-Poly1305", kdf, nonce, ct}`. AAD = canonical(bundle without `ct`). Plaintext = canonical `{package, files:{sha256: base64url}}`.
- **Keyfile** `{v:1, typ:"device-keyfile", kid, ws, actor, kdf, nonce, ct}`. AAD = canonical(keyfile without `ct`). Plaintext = 32-byte Ed25519 seed. After decryption, the derived public key must equal `kid`.

`createdAt` and event `wall` are advisory device clocks. No validity decision depends on them (ADR 0008).

## 5. Input limits (checked before parsing or decrypting)

Bundle text 64 MiB, package text 64 MiB, 20,000 events, 500 items, 25 MiB per file, event payload 64 KiB (kernel), audit path 64 nodes, scrypt cost bounds in §1.

## 6. Verification rules

A verifier receives a package (or decrypts a bundle), optional file bytes, and **trust anchors pinned out of band** (kid → principal).

1. Manifest: recompute `manifestId` and `eventsRoot`, verify the creator signature, and check that the package's event set equals the listed ids. Any failure → manifest `invalid`.
2. Each event: kernel envelope rules (strict schema, id = header hash, payload digest, Ed25519 signature) and workspace equality. Failure → `invalid`.
3. Device trust (fixpoint over intact events): anchors are owners; a device is admitted by an intact `workspace.device.admitted` signed by a trusted owner or admin acting as its admitted principal (owner admissions need an owner); a removal counts when signed by a trusted manager; a rotation counts when its certificate verifies for this workspace.
4. Event classification: signer unknown or principal mismatch → `unknown-trust`; signer removed and the event is not reachable from every removal through `prev`/`deps` within the package → `revoked-device`; otherwise `valid`.
5. Checkpoint (if present): signature, workspace, equality with the manifest's checkpoint, and an inclusion proof for every event whose `size` equals the checkpoint size. A missing or failing proof makes that event `invalid`.
6. Files: SHA-256 and size must match the manifest (`invalid` otherwise). Absent bytes → `missing` (counts as `unknown-trust` overall). Matching bytes with no signed event naming the hash → `unknown-trust`.
7. Overall = worst of all states (valid < unknown-trust < revoked-device < invalid). Without pinned anchors the manifest's own `anchors` are used and the overall result is capped at `unknown-trust`.

## 7. What a result means

- `valid`: the bytes are unchanged since signing, and the signing devices trace to the pinned anchors. **It is not evidence that the recorded facts are true**, that a person was physically present, or that a device's clock was right.
- `invalid`: something was modified, added, removed, or does not verify.
- `unknown-trust`: intact, but the signer or file cannot be traced to the pinned anchors.
- `revoked-device`: intact and attributable, but signed by a removed device without proof that it predates the removal.
- The offline verifier does not re-evaluate role permissions (AuthCausal). The ledger enforces them when events are ingested.
