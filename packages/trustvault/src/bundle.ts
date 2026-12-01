/**
 * Encrypted portable evidence bundles (USB stick, email attachment, sneakernet).
 *
 *   plaintext = canonical JSON { package, files: { sha256: base64url bytes } }
 *   header    = { v, typ, ws, aead, kdf, nonce }       (authenticated as AAD, not encrypted)
 *   ct        = XChaCha20-Poly1305(key, nonce, aad = canonical(header), plaintext)
 *
 * Key: scrypt(passphrase, salt, N, r, p) or HKDF-SHA256(X25519(ephemeral, recipient), salt = eph || recipient).
 * Encryption gives confidentiality and integrity of the container. Authorship of the contents is established
 * separately by the signed manifest and events inside, which the verifier checks after decryption.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { scrypt } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { canonicalJson, concatBytes, type CanonicalValue } from "@ghostrelay/kernel/core";
import { z } from "zod";
import { decodeB64u, encodeB64u, randomBytes } from "./bytes";
import { DEFAULT_SCRYPT, LIMITS } from "./limits";
import { parsePackage, type EvidencePackage } from "./manifest";
import { ALG, TAGS, TrustVaultError } from "./spec";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const b64 = (min: number, max: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .min(min)
    .max(max);

const ScryptKdf = z
  .object({
    alg: z.literal("scrypt"),
    logN: z.number().int().min(LIMITS.minScryptLogN).max(LIMITS.maxScryptLogN),
    r: z.number().int().min(1).max(LIMITS.maxScryptR),
    p: z.number().int().min(1).max(LIMITS.maxScryptP),
    salt: b64(22, 22),
  })
  .strict();
const RecipientKdf = z
  .object({ alg: z.literal("X25519-HKDF-SHA256"), recipient: b64(43, 43), ephemeral: b64(43, 43) })
  .strict();

export const BundleHeaderSchema = z
  .object({
    v: z.literal(1),
    typ: z.literal("evidence-bundle"),
    ws: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
    aead: z.literal(ALG.aead),
    kdf: z.discriminatedUnion("alg", [ScryptKdf, RecipientKdf]),
    nonce: b64(32, 32),
  })
  .strict();
export type BundleHeader = z.infer<typeof BundleHeaderSchema>;
export interface EncryptedBundle extends BundleHeader {
  ct: string;
}

export type BundleKey =
  | { kind: "passphrase"; passphrase: string; cost?: { logN: number; r: number; p: number } }
  | { kind: "recipient"; publicKey: Uint8Array };
export type BundleSecret =
  { kind: "passphrase"; passphrase: string } | { kind: "recipient"; secretKey: Uint8Array };

export function recipientKeyPair(): { secretKey: Uint8Array; publicKey: Uint8Array } {
  const secretKey = x25519.utils.randomSecretKey();
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

function passphraseKey(
  passphrase: string,
  salt: Uint8Array,
  c: { logN: number; r: number; p: number },
) {
  if (passphrase.length < 12)
    throw new TrustVaultError("ValidationError", "passphrase must be at least 12 characters");
  return scrypt(encoder.encode(passphrase.normalize("NFKC")), salt, {
    N: 2 ** c.logN,
    r: c.r,
    p: c.p,
    dkLen: 32,
    maxmem: 2 ** (c.logN + 7) * c.r + 1024 * 1024,
  });
}

function recipientKey(shared: Uint8Array, eph: Uint8Array, recipient: Uint8Array): Uint8Array {
  if (shared.every((b) => b === 0)) throw new TrustVaultError("DecryptError", "low-order key");
  return hkdf(sha256, shared, concatBytes(eph, recipient), TAGS.bundleInfo, 32);
}

function aad(h: BundleHeader): Uint8Array {
  return encoder.encode(canonicalJson(h));
}

export function sealBundle(
  pkg: EvidencePackage,
  files: Readonly<Record<string, Uint8Array>>,
  key: BundleKey,
): EncryptedBundle {
  const plaintext = encoder.encode(
    canonicalJson({
      package: pkg as unknown as CanonicalValue,
      files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, encodeB64u(v)])),
    }),
  );
  if (plaintext.length > LIMITS.maxPackageBytes)
    throw new TrustVaultError("LimitExceeded", "bundle contents exceed the size limit");
  const nonce = randomBytes(24);
  let header: BundleHeader;
  let k: Uint8Array;
  if (key.kind === "passphrase") {
    const cost = key.cost ?? DEFAULT_SCRYPT;
    const salt = randomBytes(16);
    k = passphraseKey(key.passphrase, salt, cost);
    header = {
      v: 1,
      typ: "evidence-bundle",
      ws: pkg.manifest.ws,
      aead: ALG.aead,
      kdf: { alg: "scrypt", ...cost, salt: encodeB64u(salt) },
      nonce: encodeB64u(nonce),
    };
  } else {
    if (key.publicKey.length !== 32)
      throw new TrustVaultError("ValidationError", "bad recipient key");
    const eph = recipientKeyPair();
    k = recipientKey(
      x25519.getSharedSecret(eph.secretKey, key.publicKey),
      eph.publicKey,
      key.publicKey,
    );
    header = {
      v: 1,
      typ: "evidence-bundle",
      ws: pkg.manifest.ws,
      aead: ALG.aead,
      kdf: {
        alg: "X25519-HKDF-SHA256",
        recipient: encodeB64u(key.publicKey),
        ephemeral: encodeB64u(eph.publicKey),
      },
      nonce: encodeB64u(nonce),
    };
  }
  const ct = xchacha20poly1305(k, nonce, aad(header)).encrypt(plaintext);
  k.fill(0);
  return { ...header, ct: encodeB64u(ct) };
}

/** Parse untrusted bundle JSON text; size limit applied before parsing. */
export function parseBundle(text: string): EncryptedBundle {
  if (text.length > LIMITS.maxBundleBytes)
    throw new TrustVaultError("LimitExceeded", "bundle exceeds the size limit");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TrustVaultError("ValidationError", "bundle is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || typeof (raw as { ct?: unknown }).ct !== "string")
    throw new TrustVaultError("ValidationError", "bundle has no ciphertext");
  const { ct, ...rest } = raw as { ct: string };
  const header = BundleHeaderSchema.safeParse(rest);
  if (!header.success)
    throw new TrustVaultError(
      "ValidationError",
      `bundle header: ${header.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
    );
  return { ...header.data, ct };
}

export interface OpenedBundle {
  pkg: EvidencePackage;
  files: Record<string, Uint8Array>;
}

/**
 * Decrypt and parse. Throws `DecryptError` for a wrong key or any modification of header or ciphertext (the two
 * are deliberately indistinguishable). `expectedWorkspace` rejects bundles for another tenant before decrypting.
 */
export function openBundle(
  bundle: EncryptedBundle,
  secret: BundleSecret,
  expectedWorkspace?: string,
): OpenedBundle {
  const { ct, ...header } = bundle;
  const parsed = BundleHeaderSchema.safeParse(header);
  if (!parsed.success) throw new TrustVaultError("ValidationError", "invalid bundle header");
  const h = parsed.data;
  if (expectedWorkspace !== undefined && h.ws !== expectedWorkspace)
    throw new TrustVaultError("AuthzError", `bundle belongs to workspace ${h.ws}`);
  const nonce = decodeB64u(h.nonce, 24);
  let k: Uint8Array;
  if (h.kdf.alg === "scrypt") {
    if (secret.kind !== "passphrase")
      throw new TrustVaultError("DecryptError", "bundle needs a passphrase");
    k = passphraseKey(secret.passphrase, decodeB64u(h.kdf.salt, 16), h.kdf);
  } else {
    if (secret.kind !== "recipient")
      throw new TrustVaultError("DecryptError", "bundle needs the recipient key");
    const recipient = decodeB64u(h.kdf.recipient, 32);
    const eph = decodeB64u(h.kdf.ephemeral, 32);
    let shared: Uint8Array;
    try {
      shared = x25519.getSharedSecret(secret.secretKey, eph);
    } catch {
      throw new TrustVaultError("DecryptError", "bundle cannot be decrypted");
    }
    k = recipientKey(shared, eph, recipient);
  }
  let plaintext: Uint8Array;
  try {
    plaintext = xchacha20poly1305(k, nonce, aad(h)).decrypt(decodeB64u(ct, LIMITS.maxBundleBytes));
  } catch {
    throw new TrustVaultError(
      "DecryptError",
      "bundle cannot be decrypted (wrong key, or the bundle was modified)",
    );
  } finally {
    k.fill(0);
  }
  let body: unknown;
  try {
    body = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new TrustVaultError("ValidationError", "bundle contents are not valid JSON");
  }
  const b = body as { package?: unknown; files?: unknown };
  if (typeof b.files !== "object" || b.files === null || Array.isArray(b.files))
    throw new TrustVaultError("ValidationError", "bundle files are malformed");
  const pkg = parsePackage(JSON.stringify(b.package));
  if (pkg.manifest.ws !== h.ws)
    throw new TrustVaultError(
      "ValidationError",
      "bundle header and manifest disagree on workspace",
    );
  const files: Record<string, Uint8Array> = {};
  for (const [sha, enc] of Object.entries(b.files as Record<string, unknown>)) {
    if (!/^[0-9a-f]{64}$/.test(sha) || typeof enc !== "string")
      throw new TrustVaultError("ValidationError", "bundle file entry is malformed");
    files[sha] = decodeB64u(enc, LIMITS.maxItemBytes);
  }
  return { pkg, files };
}
