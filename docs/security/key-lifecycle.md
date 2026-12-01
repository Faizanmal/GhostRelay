# Key lifecycle, recovery and secret management

Applies to device signing keys (Ed25519), bundle secrets and workspace trust anchors. Implementation: `packages/trustvault/src/keys.ts`, `node.ts`; browser key custody: ADR 0017, `packages/kernel/src/codec.ts`. Decision record: ADR 0026.

## 1. Key types

| Key | Where it lives | Protection | Hardware-backed? |
| --- | --- | --- | --- |
| Browser device key (preferred) | WebCrypto Ed25519 `CryptoKey`, `extractable: false`, stored in IndexedDB | The browser refuses to export it. Code running in the origin can still **use** it | No. Browser storage is not a hardware security module or TPM, even when the key is non-extractable |
| Browser device key (fallback) | Software seed in IndexedDB (ADR 0017) | Origin isolation only | No |
| Node/CLI device key | Keyfile: seed encrypted with XChaCha20-Poly1305 under a scrypt key | Passphrase strength, file permissions | No |
| Bundle passphrase | Typed by the user, or read from an environment variable named on the command line | Never stored or logged by TrustVault | n/a |
| Bundle recipient key (X25519) | Held by the recipient | Recipient's responsibility | No |
| Workspace trust anchor | The founder's device key | As above | No |

Hardware-backed custody (TPM, Secure Enclave, YubiKey/PIV, cloud HSM) is not implemented. See `docs/blockers.md`.

## 2. Generation

- Keys come from the platform CSPRNG (`crypto.getRandomValues`, WebCrypto `generateKey`). No seeds are derived from passwords or device identifiers.
- A new keyfile is sealed immediately (`sealKeyfile`). Callers drop the seed and zero buffers they own. JavaScript cannot guarantee that the garbage collector leaves no copies.

## 3. Storage rules

- Never commit, print, log or send private keys, seeds, passphrases or keyfile ciphertext to telemetry. `redactSecrets` scrubs well-known field names as defense in depth.
- Keyfiles are written with an atomic temp-file rename and mode `0600` (directory `0700`). **Windows ignores most POSIX modes.** Put keyfiles under the user profile and restrict the folder with NTFS ACLs, e.g. `icacls <dir> /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`.
- `.gitignore` excludes `*.key`, `*.pem`, `secrets/` and `.env*`. gitleaks runs in pre-commit and CI.
- Secrets reach the CLI only through environment variables named by flags (`--passphrase-env NAME`), never as arguments, so they stay out of shell history and process listings.

## 4. Rotation (planned key change)

Use when a device is replaced in an orderly way, a passphrase may have been seen, or keys reach their policy age.

1. The member creates a new key on the new device (or a new keyfile).
2. Both keys sign the rotation statement (`signRotation`): workspace, actor, old and new key ids, random nonce.
3. An owner or admin runs `rotateDeviceKey`. It appends, in order, `workspace.device.admitted` (new key, same actor and roles), `trust.key.rotated` (certificate, verified by every replica) and `workspace.device.removed` (old key).
4. Peers that sync this history reject events signed by the old key after its removal, and mark concurrent ones `SUSPECT`. Earlier events stay valid, and evidence verifiers show "signed before the device was removed".
5. Destroy the old keyfile.

A passphrase change without a key change uses `rewrapKeyfile`.

## 5. Revocation and recovery

| Situation | Procedure | What remains at risk |
| --- | --- | --- |
| Device lost | An admin runs `replaceDevice` with reason `lost`: removal first (deny wins), then the replacement is admitted. Run `detectAlerts` after the next sync to find activity concurrent with the removal | Peers that have not synced the removal still accept the key (L-RV-1). Data on the device can be read by whoever holds it (L-RV-2) |
| Device compromised | As above with reason `compromised`. Review every `revoked-device-activity` alert and its listed aggregates. Re-issue any evidence bundle the device created | As above. Events the attacker signed before the removal are attributable to the device and look legitimate |
| Keyfile passphrase forgotten | The key cannot be recovered (no escrow by design). Treat as a lost device | None beyond losing the key |
| Trust anchor key lost | Anchors cannot be rotated or removed (ADR 0021). Other owners keep administering the workspace, but nothing can be added that requires the anchor itself. Creating a new workspace with a new anchor and migrating is the only recovery. Back up the anchor keyfile offline (encrypted, two locations) | Whole-workspace trust if the anchor key is also stolen |
| Anchor key compromised | Not recoverable inside the workspace: the attacker is an owner forever there. Create a new workspace, pin its new anchor fingerprint in every verifier and stop trusting the old one | All evidence signed under the old workspace after the compromise |
| Bundle passphrase leaked | Re-seal affected bundles with a new passphrase, or use a recipient key. A bundle already copied stays readable to the holder | Confidentiality of copies |

## 6. Verifier hygiene

- Pin anchors by fingerprint (`trustvault fingerprint <kid>`) through a channel the bundle sender does not control (in person, phone call, signed letter).
- Treat `unknown-trust` and `revoked-device` as "do not rely on this without further evidence", not as a soft pass.
