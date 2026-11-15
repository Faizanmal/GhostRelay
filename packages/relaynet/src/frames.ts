/**
 * RelayNet v1 frames (docs/api/relaynet-protocol.md, ADR 0022). Clear frames: HELLO, AUTH, ERROR.
 * Everything else travels inside a sealed `S` frame. All frames are UTF-8 JSON, validated with Zod after a
 * byte-size check.
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1;
export const CAPABILITIES = ["ledger.v1", "want-by-id", "proof", "store-and-forward"] as const;

const b64u = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]*$/);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ident = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const frontier = z.record(
  z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
);

export const HelloSchema = z
  .object({
    t: z.literal("HELLO"),
    v: z.array(z.number().int().min(1).max(100)).min(1).max(8),
    ws: ident,
    dev: b64u(43, 43),
    actor: ident,
    eph: b64u(43, 43),
    nonce: b64u(22, 22),
    caps: z.array(z.string().max(40)).max(16),
    limits: z
      .object({
        maxFrameBytes: z
          .number()
          .int()
          .min(4096)
          .max(64 * 1024 * 1024),
        maxBatchEvents: z.number().int().min(1).max(4096),
      })
      .strict(),
    wall: z.number().int().min(0),
    proof: z.array(z.unknown()).max(512).optional(),
  })
  .strict();
export type Hello = z.infer<typeof HelloSchema>;

export const AuthSchema = z.object({ t: z.literal("AUTH"), sig: b64u(86, 86) }).strict();
export const ErrorCodes = [
  "unknown-frame",
  "invalid-frame",
  "auth-failed",
  "not-member",
  "wrong-workspace",
  "unsupported-version",
  "too-large",
  "rate-limited",
  "quarantined",
  "timeout",
] as const;
export const ErrorSchema = z
  .object({
    t: z.literal("ERROR"),
    code: z.enum(ErrorCodes),
    detail: z.string().max(200).optional(),
  })
  .strict();
export const SealedSchema = z
  .object({
    t: z.literal("S"),
    n: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    c: b64u(1, 96 * 1024 * 1024),
  })
  .strict();

export const HeadsSchema = z
  .object({ t: z.literal("HEADS"), frontier, missing: z.array(hex64).max(256) })
  .strict();
export const EventsSchema = z
  .object({
    t: z.literal("EVENTS"),
    batch: z.number().int().min(0),
    events: z.array(z.unknown()).max(4096),
    reply: z.boolean(),
  })
  .strict();
export const AckSchema = z
  .object({
    t: z.literal("ACK"),
    batch: z.number().int().min(0),
    frontier,
    accepted: z.number().int().min(0),
    rejected: z.number().int().min(0),
  })
  .strict();
export const WantSchema = z
  .object({ t: z.literal("WANT"), ids: z.array(hex64).min(1).max(256) })
  .strict();
export const PingSchema = z
  .object({ t: z.enum(["PING", "PONG"]), ts: z.number().int().min(0) })
  .strict();
export const ByeSchema = z.object({ t: z.literal("BYE"), reason: z.string().max(200) }).strict();

export const InnerSchema = z.discriminatedUnion("t", [
  HeadsSchema,
  EventsSchema,
  AckSchema,
  WantSchema,
  PingSchema,
  ByeSchema,
  ErrorSchema,
  z.object({ t: z.literal("BLOB_WANT"), hashes: z.array(hex64).min(1).max(16) }).strict(),
  z
    .object({
      t: z.literal("BLOB"),
      hash: hex64,
      index: z.number().int().min(0).max(100_000),
      total: z.number().int().min(1).max(100_000),
      size: z
        .number()
        .int()
        .min(0)
        .max(1024 * 1024 * 1024),
      data: z.string().regex(/^[A-Za-z0-9_-]*$/),
    })
    .strict(),
  z.object({ t: z.literal("BLOB_ACK"), hash: hex64 }).strict(),
]);
export type Inner = z.infer<typeof InnerSchema>;
export type Frontier = z.infer<typeof frontier>;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function encodeFrame(frame: object): Uint8Array {
  return encoder.encode(JSON.stringify(frame));
}

export class FrameError extends Error {
  override readonly name = "FrameError";
  constructor(
    readonly code: (typeof ErrorCodes)[number],
    message: string,
  ) {
    super(message);
  }
}

/** Size check, strict UTF-8, JSON object with a string `t`. Never throws anything but FrameError. */
export function parseFrame(
  bytes: Uint8Array,
  maxBytes: number,
): { t: string } & Record<string, unknown> {
  if (bytes.length > maxBytes)
    throw new FrameError(
      "too-large",
      `frame of ${String(bytes.length)} bytes exceeds ${String(maxBytes)}`,
    );
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(bytes));
  } catch {
    throw new FrameError("invalid-frame", "frame is not UTF-8 JSON");
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    typeof (value as { t?: unknown }).t !== "string"
  ) {
    throw new FrameError("invalid-frame", "frame is not an object with a type");
  }
  return value as { t: string } & Record<string, unknown>;
}
