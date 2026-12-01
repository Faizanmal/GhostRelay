/**
 * Device key lifecycle (docs/security/key-lifecycle.md).
 *
 * - Keyfiles: an Ed25519 seed encrypted with XChaCha20-Poly1305 under a scrypt-derived key. The header (key id,
 *   workspace, actor, KDF parameters, nonce) is authenticated as AAD, so it cannot be swapped onto another key.
 *   Software keys in a file or in browser storage are not hardware-backed: anyone who obtains the file and the
 *   passphrase, or who controls the running process, can use the key.
 * - Rotation: the old and new keys both sign a rotation statement; an admin admits the new key with the same
 *   actor and roles, records `trust.key.rotated`, then removes the old key. Events signed by the old key after
 *   its removal (in their causal past) are rejected; concurrent ones are marked SUSPECT.
 * - Lost or compromised device: no certificate is possible. An admin removes the device and admits a replacement.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scrypt } from "@noble/hashes/scrypt.js";
import {
  canonicalJson,
  softwareSigner,
  toHex,
  type Kernel,
  type Role,
  type SignedEvent,
  type Signer,
} from "@ghostrelay/kernel/core";
import { z } from "zod";
import { decodeB64u, encodeB64u, randomBytes } from "./bytes";
import { DEFAULT_SCRYPT, LIMITS } from "./limits";
import { signRotation } from "./rotation-cert";
import { TrustVaultError } from "./spec";

const encoder = new TextEncoder();

export const KeyfileHeaderSchema = z
  .object({
    v: z.literal(1),
    typ: z.literal("device-keyfile"),
    kid: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    ws: z.string().min(1).max(128),
    actor: z.string().min(1).max(128),
    kdf: z
      .object({
        alg: z.literal("scrypt"),
        logN: z.number().int().min(LIMITS.minScryptLogN).max(LIMITS.maxScryptLogN),
        r: z.number().int().min(1).max(LIMITS.maxScryptR),
        p: z.number().int().min(1).max(LIMITS.maxScryptP),
        salt: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
      })
      .strict(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
  })
  .strict();
export type KeyfileHeader = z.infer<typeof KeyfileHeaderSchema>;
export interface Keyfile extends KeyfileHeader {
  ct: string;
}

function kdf(passphrase: string, salt: Uint8Array, c: { logN: number; r: number; p: number }) {
  if (passphrase.length < 12)
    throw new TrustVaultError("ValidationError", "passphrase must be at least 12 characters");
  return scrypt(encoder.encode(passphrase.normalize("NFKC")), salt, {
    N: 2 ** c.logN,
    r: c.r,
    p: c.p,
    dkLen: 32,
  });
}

const aadOf = (h: KeyfileHeader) => encoder.encode(canonicalJson(h));

/** Generate a new device seed. The caller must seal it immediately and drop the reference. */
export function generateSeed(): Uint8Array {
  return randomBytes(32);
}

export function sealKeyfile(
  seed: Uint8Array,
  passphrase: string,
  o: { ws: string; actor: string; cost?: { logN: number; r: number; p: number } },
): Keyfile {
  if (seed.length !== 32) throw new TrustVaultError("ValidationError", "seed must be 32 bytes");
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const cost = o.cost ?? DEFAULT_SCRYPT;
  const header: KeyfileHeader = {
    v: 1,
    typ: "device-keyfile",
    kid: softwareSigner(seed).deviceId,
    ws: o.ws,
    actor: o.actor,
    kdf: { alg: "scrypt", ...cost, salt: encodeB64u(salt) },
    nonce: encodeB64u(nonce),
  };
  const key = kdf(passphrase, salt, cost);
  try {
    const ct = xchacha20poly1305(key, nonce, aadOf(header)).encrypt(seed);
    return { ...header, ct: encodeB64u(ct) };
  } finally {
    key.fill(0);
  }
}

function unseal(file: unknown, passphrase: string): { seed: Uint8Array; header: KeyfileHeader } {
  const { ct, ...rest } = (file ?? {}) as { ct?: unknown };
  const parsed = KeyfileHeaderSchema.safeParse(rest);
  if (!parsed.success || typeof ct !== "string")
    throw new TrustVaultError("ValidationError", "not a device keyfile");
  const h = parsed.data;
  const key = kdf(passphrase, decodeB64u(h.kdf.salt, 16), h.kdf);
  let seed: Uint8Array;
  try {
    seed = xchacha20poly1305(key, decodeB64u(h.nonce, 24), aadOf(h)).decrypt(decodeB64u(ct, 64));
  } catch {
    throw new TrustVaultError("DecryptError", "wrong passphrase or modified keyfile");
  } finally {
    key.fill(0);
  }
  if (softwareSigner(seed).deviceId !== h.kid) {
    seed.fill(0);
    throw new TrustVaultError("IntegrityError", "keyfile key id does not match its key");
  }
  return { seed, header: h };
}

/** Unlock a keyfile into a signer. Error messages never contain key material or the passphrase. */
export function openKeyfile(
  file: unknown,
  passphrase: string,
): { signer: Signer; header: KeyfileHeader } {
  const { seed, header } = unseal(file, passphrase);
  const signer = softwareSigner(seed); // keeps its own copy
  seed.fill(0);
  return { signer, header };
}

/** Re-encrypt under a new passphrase (passphrase change; the key itself is unchanged). */
export function rewrapKeyfile(file: Keyfile, oldPass: string, newPass: string): Keyfile {
  const { seed, header } = unseal(file, oldPass);
  try {
    return sealKeyfile(seed, newPass, { ws: header.ws, actor: header.actor });
  } finally {
    seed.fill(0);
  }
}

const SECRET_FIELD =
  /("?(?:passphrase|password|seed|secretKey|privateKey|token|ct)"?\s*[:=]\s*)("[^"]*"|[^\s,}]+)/gi;

/** Redact secret-looking fields from a log line. Defense in depth; callers must not log secrets at all. */
export function redactSecrets(line: string): string {
  return line.replace(SECRET_FIELD, (_m, prefix: string) => `${prefix}"[REDACTED]"`);
}

// ------------------------------------------------------------------ rotation and replacement

const WS_AGG = (ws: string) => ({ type: "workspace", id: ws });

export interface RotationResult {
  admitted: SignedEvent;
  rotated: SignedEvent;
  removed: SignedEvent;
  roles: Role[];
}

/**
 * Rotate a member device's key. `admin` is the kernel of an owner/admin device; `oldSigner` and `newSigner` are
 * held by the member (both must be present to sign the certificate). Anchor keys cannot be rotated this way.
 */
export async function rotateDeviceKey(o: {
  admin: Kernel;
  oldSigner: Signer;
  newSigner: Signer;
  actor: string;
  label: string;
}): Promise<RotationResult> {
  const ws = o.admin.workspaceId;
  const roles = [...o.admin.memberRoles(o.oldSigner.deviceId, o.actor)] as Role[];
  if (!roles.length)
    throw new TrustVaultError("AuthzError", "old key is not an admitted device for this actor");
  const cert = await signRotation(ws, o.oldSigner, o.newSigner, o.actor, toHex(randomBytes(16)));
  const admitted = await o.admin.append({
    type: "workspace.device.admitted",
    aggregate: WS_AGG(ws),
    payload: { device: o.newSigner.deviceId, actor: o.actor, roles, label: o.label },
  });
  const rotated = await o.admin.append({
    type: "trust.key.rotated",
    aggregate: WS_AGG(ws),
    payload: { ...cert },
  });
  const removed = await o.admin.append({
    type: "workspace.device.removed",
    aggregate: WS_AGG(ws),
    payload: {
      device: o.oldSigner.deviceId,
      reason: `key rotated to ${o.newSigner.deviceId.slice(0, 8)}`,
    },
  });
  return { admitted, rotated, removed, roles };
}

/** Recovery for a lost or compromised device: remove it first (deny wins), then admit the replacement. */
export async function replaceDevice(o: {
  admin: Kernel;
  lostDevice: string;
  replacement: Signer;
  actor: string;
  roles: Role[];
  reason: "lost" | "compromised";
  label: string;
}): Promise<{ removed: SignedEvent; admitted: SignedEvent }> {
  const ws = o.admin.workspaceId;
  const removed = await o.admin.append({
    type: "workspace.device.removed",
    aggregate: WS_AGG(ws),
    payload: { device: o.lostDevice, reason: `device ${o.reason}` },
  });
  const admitted = await o.admin.append({
    type: "workspace.device.admitted",
    aggregate: WS_AGG(ws),
    payload: { device: o.replacement.deviceId, actor: o.actor, roles: o.roles, label: o.label },
  });
  return { removed, admitted };
}
