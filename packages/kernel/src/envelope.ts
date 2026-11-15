/**
 * Versioned event envelope v1 (ADR 0021 §3).
 *   id            = hex(SHA-256(canonical(header)))
 *   sig           = Ed25519(dev, "ghostrelay/event/v1\0" || bytes(id))
 *   payloadDigest = hex(SHA-256(canonical(payload)))
 */
import { z } from "zod";
import {
  b64uDecode,
  b64uEncode,
  canonicalBytes,
  concatBytes,
  fromHex,
  sha256Hex,
  utf8,
  verifyEd25519,
  type CanonicalValue,
  type Signer,
} from "./codec";

export const ENVELOPE_VERSION = 1;
export const TAG_EVENT = utf8("ghostrelay/event/v1\0");
export const MAX_DEPS = 32;
export const MAX_PAYLOAD_BYTES = 64 * 1024;

const hex64 = z.string().regex(/^[0-9a-f]{64}$/, "expected 64 lowercase hex characters");
const deviceId = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "expected a base64url Ed25519 public key");
export const IdentifierSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/, "invalid identifier");
const safeInt = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const HeaderSchema = z
  .object({
    v: z.literal(ENVELOPE_VERSION),
    ws: IdentifierSchema,
    dev: deviceId,
    actor: IdentifierSchema,
    seq: safeInt.min(1),
    prev: hex64.nullable(),
    deps: z.array(hex64).max(MAX_DEPS),
    lamport: safeInt.min(1),
    wall: safeInt,
    agg: z.object({ type: z.string().regex(/^[a-z][a-z_]{0,39}$/), id: IdentifierSchema }).strict(),
    type: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,4}$/, "event type must be dotted lowercase"),
    schema: z.number().int().min(1).max(1000),
    payloadDigest: hex64,
  })
  .strict()
  .superRefine((h, ctx) => {
    if ((h.seq === 1) !== (h.prev === null))
      ctx.addIssue({ code: "custom", message: "prev must be null exactly when seq = 1" });
    for (let i = 1; i < h.deps.length; i++) {
      if ((h.deps[i - 1] ?? "") >= (h.deps[i] ?? "")) {
        ctx.addIssue({ code: "custom", message: "deps must be sorted and unique" });
        break;
      }
    }
    if (h.prev !== null && h.deps.includes(h.prev))
      ctx.addIssue({ code: "custom", message: "deps must not repeat prev" });
  });

export type EventHeader = z.infer<typeof HeaderSchema>;
export type Payload = Record<string, CanonicalValue>;

export interface SignedEvent {
  id: string;
  header: EventHeader;
  sig: string;
  payload: Payload;
}

export function headerId(header: EventHeader): string {
  return sha256Hex(canonicalBytes(header));
}

export function payloadDigest(payload: Payload): string {
  return sha256Hex(canonicalBytes(payload));
}

export function signingMessage(id: string): Uint8Array {
  return concatBytes(TAG_EVENT, fromHex(id));
}

export async function signHeader(
  header: EventHeader,
  payload: Payload,
  signer: Signer,
): Promise<SignedEvent> {
  if (header.dev !== signer.deviceId) throw new Error("header device does not match the signer");
  const id = headerId(header);
  const sig = b64uEncode(await signer.sign(signingMessage(id)));
  return { id, header, sig, payload };
}

export type IntegrityProblem = "schema" | "oversize" | "bad-hash" | "bad-sig" | "bad-payload";
export interface IntegrityFailure {
  problem: IntegrityProblem;
  detail: string;
}

/** Everything except the signature check, which callers run through a `Verifier` (possibly async). */
export function checkStructure(
  raw: unknown,
): IntegrityFailure | { publicKey: Uint8Array; message: Uint8Array; signature: Uint8Array } {
  const result = verifyIntegrity(raw, true);
  if (result) return result;
  const e = raw as SignedEvent;
  let signature: Uint8Array;
  try {
    signature = b64uDecode(e.sig);
  } catch {
    return { problem: "bad-sig", detail: "signature is not canonical base64url" };
  }
  return { publicKey: b64uDecode(e.header.dev), message: signingMessage(e.id), signature };
}

/**
 * Structural and cryptographic verification, independent of any ledger state.
 * Stops at the first failure. Returns null when the event is intact.
 */
export function verifyIntegrity(raw: unknown, skipSignature = false): IntegrityFailure | null {
  if (typeof raw !== "object" || raw === null)
    return { problem: "schema", detail: "event is not an object" };
  const candidate = raw as Partial<Record<keyof SignedEvent, unknown>>;
  const keys = Object.keys(candidate).sort().join(",");
  if (keys !== "header,id,payload,sig")
    return { problem: "schema", detail: `unexpected event fields: ${keys}` };
  const parsed = HeaderSchema.safeParse(candidate.header);
  if (!parsed.success)
    return { problem: "schema", detail: parsed.error.issues.map((i) => i.message).join("; ") };
  const header = parsed.data;
  if (typeof candidate.id !== "string" || typeof candidate.sig !== "string") {
    return { problem: "schema", detail: "id and sig must be strings" };
  }
  const payload = candidate.payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return { problem: "schema", detail: "payload must be an object" };
  }
  let payloadBytes: Uint8Array;
  let headerBytes: Uint8Array;
  try {
    payloadBytes = canonicalBytes(payload as CanonicalValue);
    headerBytes = canonicalBytes(candidate.header as CanonicalValue);
  } catch (error) {
    return { problem: "schema", detail: `not canonicalizable: ${(error as Error).message}` };
  }
  if (payloadBytes.length > MAX_PAYLOAD_BYTES)
    return { problem: "oversize", detail: `payload ${String(payloadBytes.length)} bytes` };
  // Hash the header exactly as received (parsed equals input because the schema is strict and lossless).
  if (sha256Hex(headerBytes) !== candidate.id)
    return { problem: "bad-hash", detail: "id does not match the header hash" };
  if (sha256Hex(payloadBytes) !== header.payloadDigest)
    return { problem: "bad-payload", detail: "payload digest mismatch" };
  if (skipSignature) return null;
  let sig: Uint8Array;
  try {
    sig = b64uDecode(candidate.sig);
  } catch {
    return { problem: "bad-sig", detail: "signature is not canonical base64url" };
  }
  if (!verifyEd25519(b64uDecode(header.dev), signingMessage(candidate.id), sig)) {
    return { problem: "bad-sig", detail: "signature does not verify" };
  }
  return null;
}

/** Linearization key: (lamport, dev, id). Lamport strictly increases along prev/deps edges (ADR 0021 §4). */
export function compareLin(a: EventHeaderRef, b: EventHeaderRef): number {
  if (a.lamport !== b.lamport) return a.lamport - b.lamport;
  if (a.dev !== b.dev) return a.dev < b.dev ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface EventHeaderRef {
  id: string;
  lamport: number;
  dev: string;
}

export function linRef(event: SignedEvent): EventHeaderRef {
  return { id: event.id, lamport: event.header.lamport, dev: event.header.dev };
}
