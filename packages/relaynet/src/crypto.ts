/**
 * Handshake transcript, signatures and the sealed channel (ADR 0022 §3-4). Audited @noble libraries only.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  verifyEd25519,
  type CanonicalValue,
  type Signer,
} from "@ghostrelay/kernel/core";
import { bulkDecode, bulkEncode } from "./bulk-codec";

const encoder = new TextEncoder();
export const TAG_HANDSHAKE = encoder.encode("ghostrelay/hs/v1\0");
const SESSION_INFO = encoder.encode("ghostrelay/session/v1");

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

export interface Ephemeral {
  secret: Uint8Array;
  publicKey: string;
}

export function ephemeral(): Ephemeral {
  const secret = x25519.utils.randomSecretKey();
  return { secret, publicKey: b64uEncode(x25519.getPublicKey(secret)) };
}

export function transcriptHash(helloI: CanonicalValue, helloR: CanonicalValue): Uint8Array {
  return sha256(encoder.encode(canonicalJson({ i: helloI, r: helloR })));
}

function authMessage(transcript: Uint8Array, role: "I" | "R"): Uint8Array {
  return concatBytes(TAG_HANDSHAKE, transcript, encoder.encode(role));
}

export async function signTranscript(
  signer: Signer,
  transcript: Uint8Array,
  role: "I" | "R",
): Promise<string> {
  return b64uEncode(await signer.sign(authMessage(transcript, role)));
}

export function verifyTranscript(
  dev: string,
  transcript: Uint8Array,
  role: "I" | "R",
  sig: string,
): boolean {
  try {
    return verifyEd25519(b64uDecode(dev), authMessage(transcript, role), b64uDecode(sig));
  } catch {
    return false;
  }
}

export interface SessionKeys {
  send: Uint8Array;
  receive: Uint8Array;
}

/** HKDF-SHA256 over the X25519 shared secret, salted with the transcript; one key per direction. */
export function deriveKeys(
  secret: Uint8Array,
  peerEph: string,
  transcript: Uint8Array,
  role: "I" | "R",
): SessionKeys {
  const shared = x25519.getSharedSecret(secret, b64uDecode(peerEph));
  if (shared.every((b) => b === 0)) throw new Error("low-order ephemeral key");
  const okm = hkdf(sha256, shared, transcript, SESSION_INFO, 64);
  const i2r = okm.slice(0, 32);
  const r2i = okm.slice(32, 64);
  return role === "I" ? { send: i2r, receive: r2i } : { send: r2i, receive: i2r };
}

function nonceFor(seq: number): Uint8Array {
  const nonce = new Uint8Array(24);
  new DataView(nonce.buffer).setBigUint64(16, BigInt(seq));
  return nonce;
}

export function seal(key: Uint8Array, seq: number, aad: Uint8Array, plaintext: Uint8Array): string {
  return bulkEncode(xchacha20poly1305(key, nonceFor(seq), aad).encrypt(plaintext));
}

/** Returns null when authentication fails (corruption, tampering, wrong key or wrong sequence number). */
export function open(
  key: Uint8Array,
  seq: number,
  aad: Uint8Array,
  ciphertext: string,
): Uint8Array | null {
  try {
    return xchacha20poly1305(key, nonceFor(seq), aad).decrypt(bulkDecode(ciphertext));
  } catch {
    return null;
  }
}

/** Sliding replay window over sequence numbers: rejects duplicates and very old frames, allows reordering. */
export class ReplayWindow {
  private highest = -1;
  private readonly seen = new Set<number>();
  constructor(private readonly size: number) {}

  accept(seq: number): boolean {
    if (seq <= this.highest - this.size || this.seen.has(seq)) return false;
    this.seen.add(seq);
    if (seq > this.highest) {
      this.highest = seq;
      for (const s of this.seen) if (s <= this.highest - this.size) this.seen.delete(s);
    }
    return true;
  }
}
