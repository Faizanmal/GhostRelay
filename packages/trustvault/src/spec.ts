/**
 * TrustVault cryptographic conventions (normative text: docs/security/trustvault-crypto-spec.md, ADR 0026).
 *
 * - Canonical serialization: `canonicalJson` (RFC 8785 for the permitted value set: null, booleans, safe
 *   integers, strings, arrays, objects; no floats). Every signed or hashed structure is canonicalized first.
 * - Signatures: Ed25519 (RFC 8032), strict verification (`zip215: false`) through the kernel verifier.
 * - Hashes: SHA-256, lowercase hex for content addresses and ids.
 * - Authenticated encryption uses XChaCha20-Poly1305 with a 24-byte random nonce; keys come from scrypt (passphrase) or
 *   X25519 + HKDF-SHA256 (recipient key).
 * - Key identifier (`kid`): the base64url (no padding) raw 32-byte Ed25519 public key, identical to the kernel
 *   device id. A display fingerprint is the first 16 bytes of SHA-256(public key) in hex, in groups of 4.
 * - Domain separation: every signature covers `TAG || message` where TAG is a distinct NUL-terminated string.
 */
import { b64uDecode, sha256Hex, utf8 } from "@ghostrelay/kernel/core";

export const ALG = {
  signature: "Ed25519",
  hash: "SHA-256",
  aead: "XChaCha20-Poly1305",
  passphraseKdf: "scrypt",
  recipientKex: "X25519-HKDF-SHA256",
  canonical: "RFC8785-safe-integer-subset",
} as const;

export const TAGS = {
  manifest: utf8("ghostrelay/evidence-manifest/v1\0"),
  checkpoint: utf8("ghostrelay/audit-checkpoint/v1\0"),
  rotation: utf8("ghostrelay/key-rotation/v1\0"),
  bundleInfo: utf8("ghostrelay/evidence-bundle/v1"),
  keyfileInfo: utf8("ghostrelay/keyfile/v1"),
} as const;

const KID = /^[A-Za-z0-9_-]{43}$/;

export function isKid(text: string): boolean {
  if (!KID.test(text)) return false;
  try {
    return b64uDecode(text).length === 32;
  } catch {
    return false;
  }
}

/** Human-comparable fingerprint of a key id, e.g. "3f2a 91c0 ..." (8 groups of 4 hex digits). */
export function keyFingerprint(kid: string): string {
  const hex = sha256Hex(b64uDecode(kid)).slice(0, 32);
  return hex.match(/.{4}/g)?.join(" ") ?? hex;
}

export class TrustVaultError extends Error {
  override readonly name = "TrustVaultError";
  constructor(
    readonly code:
      | "IntegrityError"
      | "ValidationError"
      | "DecryptError"
      | "LimitExceeded"
      | "AuthzError"
      | "NotFound",
    message: string,
  ) {
    super(message);
  }
}
