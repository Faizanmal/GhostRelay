/**
 * Offline verification of GhostRelay offline grants and revocation lists, plus device request
 * signing strings. Mirrors services/api/src/ghostrelay_api/identity/grants.py byte for byte
 * (docs/security/offline-authorization.md). Uses audited @noble libraries only.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export const TAG_GRANT = encoder.encode("ghostrelay/grant/v1\0");
export const TAG_REVOCATIONS = encoder.encode("ghostrelay/revocations/v1\0");
export const TAG_REQUEST = "ghostrelay/req/v1";

export class TrustError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrustError";
  }
}

// ------------------------------------------------------------------ encoding

export function b64uEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64uDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length > 8192)
    throw new TrustError("invalid base64url");
  const padded =
    text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new TrustError("invalid base64url");
  }
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  // Reject non-canonical encodings (non-zero trailing bits) so one byte string has exactly one token form.
  if (b64uEncode(bytes) !== text) throw new TrustError("non-canonical base64url");
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export type CanonicalValue =
  null | boolean | number | string | CanonicalValue[] | { [key: string]: CanonicalValue };

/** Deterministic JSON (ADR 0006): sorted keys, no whitespace, safe integers only, no floats. */
export function canonicalJson(value: CanonicalValue): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new TrustError("only safe integers are allowed in signed data");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k] as CanonicalValue)}`).join(",")}}`;
}

// ------------------------------------------------------------------ tokens

export interface OfflineGrant {
  v: 1;
  typ: "offline-grant";
  jti: string;
  iss: string;
  kid: string;
  sub: string;
  dev: string;
  dpk: string;
  caps: string[];
  iat: number;
  nbf: number;
  exp: number;
  rev: number;
}

export interface RevocationList {
  v: 1;
  typ: "revocation-list";
  iss: string;
  kid: string;
  epoch: number;
  iat: number;
  grants: string[];
  devices: string[];
}

/** Workspace public keys by key id (raw 32-byte Ed25519 keys). */
export type KeySet = Record<string, Uint8Array>;

function decodeToken(
  token: string,
  prefix: string,
  tag: Uint8Array,
  keys: KeySet,
): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== prefix) throw new TrustError("malformed token");
  let body: Uint8Array;
  let signature: Uint8Array;
  let payload: unknown;
  try {
    body = b64uDecode(parts[1] ?? "");
    signature = b64uDecode(parts[2] ?? "");
    payload = JSON.parse(decoder.decode(body));
  } catch {
    throw new TrustError("malformed token");
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload))
    throw new TrustError("malformed token");
  let canonical: string;
  try {
    canonical = canonicalJson(payload as CanonicalValue);
  } catch {
    throw new TrustError("payload is not canonical");
  }
  if (canonical !== decoder.decode(body)) throw new TrustError("payload is not canonical");
  const record = payload as Record<string, unknown>;
  const key = keys[String(record["kid"])];
  if (!key) throw new TrustError("unknown signing key");
  let ok = false;
  try {
    ok = signature.length === 64 && ed25519.verify(signature, concat(tag, body), key);
  } catch {
    ok = false;
  }
  if (!ok) throw new TrustError("invalid signature");
  return record;
}

export function verifyRevocationList(
  token: string,
  opts: { workspaceId: string; keys: KeySet },
): RevocationList {
  const payload = decodeToken(token, "rlv1", TAG_REVOCATIONS, opts.keys);
  if (payload["typ"] !== "revocation-list" || payload["iss"] !== opts.workspaceId) {
    throw new TrustError("revocation list is for another workspace");
  }
  return payload as unknown as RevocationList;
}

/** Keep only the newest verified list: a lower epoch never replaces a higher one (rollback protection). */
export function newerRevocationList(
  current: RevocationList | null,
  candidate: RevocationList,
): RevocationList {
  return current && current.epoch >= candidate.epoch ? current : candidate;
}

export interface VerifyGrantOptions {
  workspaceId: string;
  keys: KeySet;
  /** Verifier clock, unix seconds. */
  now: number;
  skewSeconds?: number;
  revocations?: RevocationList | null;
  devicePublicKey?: Uint8Array;
}

export function verifyOfflineGrant(token: string, opts: VerifyGrantOptions): OfflineGrant {
  const payload = decodeToken(token, "grv1", TAG_GRANT, opts.keys);
  const skew = opts.skewSeconds ?? 300;
  if (payload["v"] !== 1 || payload["typ"] !== "offline-grant")
    throw new TrustError("unsupported grant type");
  if (payload["iss"] !== opts.workspaceId)
    throw new TrustError("grant was issued by another workspace");
  const nbf = Number(payload["nbf"]);
  const exp = Number(payload["exp"]);
  if (opts.now + skew < nbf) throw new TrustError("grant not yet valid");
  if (opts.now - skew >= exp) throw new TrustError("grant expired");
  if (opts.devicePublicKey && b64uEncode(opts.devicePublicKey) !== payload["dpk"]) {
    throw new TrustError("grant is bound to a different device key");
  }
  const revocations = opts.revocations;
  if (revocations) {
    if (revocations.grants.includes(String(payload["jti"]))) throw new TrustError("grant revoked");
    if (revocations.devices.includes(String(payload["dev"])))
      throw new TrustError("device revoked");
  }
  return payload as unknown as OfflineGrant;
}

/** `resourcePath` lists the target resource id followed by its ancestors. */
export function capabilityAllows(
  caps: readonly string[],
  permission: string,
  resourcePath: readonly string[] = [],
): boolean {
  if (caps.includes(permission)) return true;
  return resourcePath.some((id) => caps.includes(`${permission}@${id}`));
}

// ------------------------------------------------------------------ device requests

export function requestSigningString(input: {
  method: string;
  pathWithQuery: string;
  body: Uint8Array;
  timestamp: string;
  nonce: string;
  deviceId: string;
}): Uint8Array {
  const lines = [
    TAG_REQUEST,
    input.method.toUpperCase(),
    input.pathWithQuery,
    hex(sha256(input.body)),
    input.timestamp,
    input.nonce,
    input.deviceId,
  ];
  return encoder.encode(lines.join("\n"));
}

/** Software signing (tests, Node agents). Browsers use WebCrypto non-extractable keys instead. */
export function signWithSeed(seed: Uint8Array, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, seed);
}

export function publicKeyFromSeed(seed: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(seed);
}

export function verifySignature(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/** 6-digit short authentication string shown during enrollment (matches the server). */
export function shortAuthenticationString(publicKey: Uint8Array, challenge: Uint8Array): string {
  const digest = sha256(concat(encoder.encode("ghostrelay/sas/v1\0"), publicKey, challenge));
  const view = new DataView(digest.buffer, digest.byteOffset, 4);
  return String(view.getUint32(0) % 1_000_000).padStart(6, "0");
}
