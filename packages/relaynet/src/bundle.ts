/**
 * Encrypted portable workspace bundles (ADR 0022 §7).
 *
 *   file      = "GRBUNDLE2\n" + headerLine + "\n" + ciphertext
 *   header    = {"v":1,"kdf":{"alg":"raw"} | {"alg":"scrypt","N","r","p","salt"},"nonce"}
 *   cipher    = XChaCha20-Poly1305(key, nonce, aad = headerLine)
 *   plaintext = gzip(canonical body), body = {v, ws, anchors, from, createdAt, frontier, events, sig}
 *   sig       = Ed25519(from.dev, "ghostrelay/bundle/v1\0" || canonical(body without sig))
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { z } from "zod";
import {
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  verifyEd25519,
  type CanonicalValue,
  type Kernel,
  type IngestOutcome,
  type Signer,
} from "@ghostrelay/kernel/core";
import { randomBytes } from "./crypto";
import type { Frontier } from "./frames";
import { DEFAULT_LIMITS, type Limits } from "./limits";

const encoder = new TextEncoder();
const MAGIC = encoder.encode("GRBUNDLE2\n");
const TAG_BUNDLE = encoder.encode("ghostrelay/bundle/v1\0");
const KEY_PREFIX = "GRK1.";
const SCRYPT = { N: 2 ** 15, r: 8 as const, p: 1 as const };

export class BundleError extends Error {
  override readonly name = "BundleError";
}

export type BundleKey = { raw: Uint8Array } | { passphrase: string };

export function newKeyCode(): string {
  return KEY_PREFIX + b64uEncode(randomBytes(32));
}

export function parseKeyCode(code: string): BundleKey {
  const t = code.trim();
  if (t.startsWith(KEY_PREFIX)) {
    const raw = b64uDecode(t.slice(KEY_PREFIX.length));
    if (raw.length !== 32) throw new BundleError("key code must hold 32 bytes");
    return { raw };
  }
  if (t.length < 12) throw new BundleError("passphrases need at least 12 characters");
  return { passphrase: t };
}

const HeaderSchema = z
  .object({
    v: z.literal(1),
    kdf: z.discriminatedUnion("alg", [
      z.object({ alg: z.literal("raw") }).strict(),
      z
        .object({
          alg: z.literal("scrypt"),
          N: z
            .number()
            .int()
            .min(2 ** 14)
            .max(2 ** 17),
          r: z.literal(8),
          p: z.literal(1),
          salt: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
        })
        .strict(),
    ]),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
  })
  .strict();

const BodySchema = z
  .object({
    v: z.literal(1),
    ws: z.string().min(1).max(128),
    anchors: z.record(z.string().regex(/^[A-Za-z0-9_-]{43}$/), z.string().min(1).max(128)),
    from: z
      .object({ dev: z.string().regex(/^[A-Za-z0-9_-]{43}$/), actor: z.string().min(1).max(128) })
      .strict(),
    createdAt: z.number().int().min(0),
    frontier: z.record(z.string(), z.number().int().min(0)),
    events: z.array(z.unknown()).max(200_000),
    sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
export type BundleBody = z.infer<typeof BodySchema>;

async function deriveKey(
  key: BundleKey,
  kdf: z.infer<typeof HeaderSchema>["kdf"],
): Promise<Uint8Array> {
  if ("raw" in key) {
    if (kdf.alg !== "raw")
      throw new BundleError("this bundle is protected by a passphrase, not a key code");
    return key.raw;
  }
  if (kdf.alg !== "scrypt")
    throw new BundleError("this bundle is protected by a key code, not a passphrase");
  return scryptAsync(encoder.encode(key.passphrase.normalize("NFKC")), b64uDecode(kdf.salt), {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    dkLen: 32,
  });
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Streaming gunzip that aborts past `maxBytes` or `maxRatio` x input (decompression-bomb guard). */
export async function boundedGunzip(
  bytes: Uint8Array,
  maxBytes: number,
  maxRatio: number,
): Promise<Uint8Array> {
  const cap = Math.min(maxBytes, Math.max(1024 * 1024, bytes.length * maxRatio));
  const reader = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        await reader.cancel();
        throw new BundleError(`decompressed size exceeds the limit of ${String(cap)} bytes`);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof BundleError) throw error;
    throw new BundleError("bundle content is not valid gzip");
  }
  return concatBytes(...chunks);
}

function signingBytes(body: Omit<BundleBody, "sig">): Uint8Array {
  return concatBytes(TAG_BUNDLE, encoder.encode(canonicalJson(body as unknown as CanonicalValue)));
}

export interface ExportOptions {
  kernel: Kernel;
  signer: Signer;
  actor: string;
  workspaceId: string;
  anchors: Record<string, string>;
  key: BundleKey;
  /** Only events the holder of this frontier lacks (incremental bundle); default: everything. */
  since?: Frontier;
  now?: () => number;
}

export async function exportBundle(
  o: ExportOptions,
): Promise<{ bytes: Uint8Array; events: number }> {
  const events = o.since ? o.kernel.missingFor(o.since) : o.kernel.linearized();
  const unsigned = {
    v: 1 as const,
    ws: o.workspaceId,
    anchors: o.anchors,
    from: { dev: o.signer.deviceId, actor: o.actor },
    createdAt: Math.trunc((o.now ?? Date.now)()),
    frontier: o.kernel.frontier(),
    events: events as unknown[],
  };
  const sig = b64uEncode(await o.signer.sign(signingBytes(unsigned)));
  const body = { ...unsigned, sig };
  const plaintext = await gzip(encoder.encode(canonicalJson(body as unknown as CanonicalValue)));
  const kdf =
    "raw" in o.key
      ? { alg: "raw" as const }
      : { alg: "scrypt" as const, ...SCRYPT, salt: b64uEncode(randomBytes(16)) };
  const nonce = randomBytes(24);
  const headerLine = encoder.encode(JSON.stringify({ v: 1, kdf, nonce: b64uEncode(nonce) }));
  const key = await deriveKey(o.key, kdf);
  const ciphertext = xchacha20poly1305(key, nonce, headerLine).encrypt(plaintext);
  return {
    bytes: concatBytes(MAGIC, headerLine, encoder.encode("\n"), ciphertext),
    events: events.length,
  };
}

/** Decrypt, decompress (bounded), validate and verify the creator signature. Never touches the ledger. */
export async function openBundle(
  bytes: Uint8Array,
  key: BundleKey,
  limits: Pick<
    Limits,
    "maxBundleBytes" | "maxDecompressedBytes" | "maxCompressionRatio"
  > = DEFAULT_LIMITS,
): Promise<BundleBody> {
  if (bytes.length > limits.maxBundleBytes)
    throw new BundleError(`bundle exceeds ${String(limits.maxBundleBytes)} bytes`);
  if (bytes.length < MAGIC.length + 2 || !MAGIC.every((b, i) => bytes[i] === b))
    throw new BundleError("not a GhostRelay bundle");
  const rest = bytes.subarray(MAGIC.length);
  const nl = rest.indexOf(10);
  if (nl < 0 || nl > 2048) throw new BundleError("bundle header is missing or too long");
  const headerLine = rest.subarray(0, nl);
  let header: z.infer<typeof HeaderSchema>;
  try {
    header = HeaderSchema.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerLine)),
    );
  } catch {
    throw new BundleError("bundle header is malformed");
  }
  const k = await deriveKey(key, header.kdf);
  let plaintext: Uint8Array;
  try {
    plaintext = xchacha20poly1305(k, b64uDecode(header.nonce), headerLine).decrypt(
      rest.subarray(nl + 1),
    );
  } catch {
    throw new BundleError("wrong key, or the bundle was corrupted or modified");
  }
  const json = await boundedGunzip(
    plaintext,
    limits.maxDecompressedBytes,
    limits.maxCompressionRatio,
  );
  let body: BundleBody;
  try {
    body = BodySchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)));
  } catch {
    throw new BundleError("bundle content is malformed");
  }
  const { sig, ...unsigned } = body;
  if (!verifyEd25519(b64uDecode(body.from.dev), signingBytes(unsigned), b64uDecode(sig)))
    throw new BundleError("bundle signature does not verify");
  return body;
}

/** Import into a kernel through the full ingestion pipeline (idempotent, P-IDEM-3). */
export async function importBundle(
  kernel: Kernel,
  body: BundleBody,
  workspaceId: string,
): Promise<{
  accepted: number;
  duplicate: number;
  pending: number;
  quarantined: number;
  outcomes: IngestOutcome[];
}> {
  if (body.ws !== workspaceId) throw new BundleError(`bundle belongs to workspace ${body.ws}`);
  const outcomes: IngestOutcome[] = [];
  for (let i = 0; i < body.events.length; i += 500)
    outcomes.push(...(await kernel.ingest(body.events.slice(i, i + 500))));
  const count = (r: IngestOutcome["result"]) => outcomes.filter((o) => o.result === r).length;
  return {
    accepted: count("accepted"),
    duplicate: count("duplicate"),
    pending: count("pending"),
    quarantined: count("quarantined"),
    outcomes,
  };
}
