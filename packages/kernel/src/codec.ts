/** Deterministic encoding, hashing and signatures (ADR 0006, ADR 0021 §3). Audited @noble libraries only. */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { b64uDecode, b64uEncode, canonicalJson, type CanonicalValue } from "@ghostrelay/trust";

export { b64uDecode, b64uEncode, canonicalJson, type CanonicalValue };

const encoder = new TextEncoder();

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

/** Canonical bytes: RFC 8785 output for the permitted value set (no floats). */
/** Text form of a schema-validated field (strings pass through; anything else is JSON, never "[object Object]"). */
export function asText(value: CanonicalValue | undefined): string {
  if (typeof value === "string") return value;
  return value === undefined ? "" : JSON.stringify(value);
}

export function canonicalBytes(value: CanonicalValue): Uint8Array {
  return utf8(canonicalJson(value));
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

const HEX = /^(?:[0-9a-f]{2})*$/;

export function fromHex(text: string): Uint8Array {
  if (!HEX.test(text)) throw new TypeError("invalid lowercase hex");
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function sha256Hex(bytes: Uint8Array): string {
  return toHex(sha256(bytes));
}

export function sha256Bytes(bytes: Uint8Array): Uint8Array {
  return sha256(bytes);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Ed25519 verification, strict RFC 8032 / FIPS 186-5 mode (`zip215: false`: canonical encodings only).
 * Every replica must accept exactly the same signatures, otherwise ledgers diverge, so this single rule is
 * the default everywhere. Never throws: malformed input is simply invalid.
 */
export function verifyEd25519(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  try {
    return ed25519.verify(signature, message, publicKey, { zip215: false });
  } catch {
    return false;
  }
}

/** Signature verification port. */
export interface Verifier {
  readonly name: string;
  verify(
    publicKey: Uint8Array,
    message: Uint8Array,
    signature: Uint8Array,
  ): boolean | Promise<boolean>;
}

export const nobleStrictVerifier: Verifier = {
  name: "noble-ed25519-strict",
  verify: verifyEd25519,
};

/**
 * Native WebCrypto Ed25519 (about 27x faster than noble on the dev machine, see the kernel benchmark).
 * EXPERIMENTAL: platform implementations (BoringSSL, OpenSSL, NSS) are not guaranteed to agree with each other
 * or with noble on crafted edge-case signatures (small-order points, non-canonical encodings). Honest
 * signatures verify identically. Use only when every replica in a workspace uses the same engine.
 */
export function webCryptoVerifier(subtle: SubtleCrypto = crypto.subtle): Verifier {
  const keys = new Map<string, Promise<CryptoKey>>();
  return {
    name: "webcrypto-ed25519",
    async verify(publicKey, message, signature) {
      if (publicKey.length !== 32 || signature.length !== 64) return false;
      const id = b64uEncode(publicKey);
      let key = keys.get(id);
      if (!key) {
        key = subtle.importKey("raw", publicKey as BufferSource, { name: "Ed25519" }, false, [
          "verify",
        ]);
        keys.set(id, key);
      }
      try {
        return await subtle.verify(
          { name: "Ed25519" },
          await key,
          signature as BufferSource,
          message as BufferSource,
        );
      } catch {
        return false;
      }
    },
  };
}

/** Device signing key. Implementations: software seed (tests, Node) or WebCrypto non-extractable key (browsers). */
export interface Signer {
  /** base64url raw Ed25519 public key; this is the device id. */
  readonly deviceId: string;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

export function softwareSigner(seed: Uint8Array): Signer {
  if (seed.length !== 32) throw new TypeError("Ed25519 seed must be 32 bytes");
  const key = seed.slice();
  return {
    deviceId: b64uEncode(ed25519.getPublicKey(key)),
    sign: (message) => Promise.resolve(ed25519.sign(message, key)),
  };
}

/** Browser signer backed by a WebCrypto Ed25519 key pair (private key may be non-extractable). */
export async function webCryptoSigner(pair: CryptoKeyPair): Promise<Signer> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    deviceId: b64uEncode(raw),
    sign: async (message) =>
      new Uint8Array(
        await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, message as BufferSource),
      ),
  };
}
