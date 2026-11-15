/**
 * Optical transfer of bundles as single or animated multi-frame QR codes (ADR 0022 §8).
 *
 *   frame = "GRQ1|<transfer>|<index>|<total>|<digest16>|<base64url chunk>"
 *
 * `digest16` is the first 16 hex characters of SHA-256 over the whole bundle; the receiver checks the full
 * SHA-256 recomputed over the assembled bytes against it, then the bundle's own AEAD and signature.
 * Frames are accepted in any order with duplicates, so an interrupted scan resumes where it stopped.
 */
import jsQR from "jsqr";
import QRCode from "qrcode";
import { b64uDecode, b64uEncode, concatBytes, sha256Hex } from "@ghostrelay/kernel/core";
import { randomBytes } from "./crypto";
import { DEFAULT_LIMITS } from "./limits";

const FRAME = /^GRQ1\|([A-Za-z0-9_-]{8})\|(\d{1,5})\|(\d{1,5})\|([0-9a-f]{16})\|([A-Za-z0-9_-]+)$/;
/** Chunk bytes per frame: about 1 KiB keeps codes at a version that phone cameras read reliably. */
export const DEFAULT_CHUNK = 900;

export function qrFrames(bundle: Uint8Array, chunk = DEFAULT_CHUNK): string[] {
  const transfer = b64uEncode(randomBytes(6));
  const digest = sha256Hex(bundle).slice(0, 16);
  const total = Math.max(1, Math.ceil(bundle.length / chunk));
  if (total > DEFAULT_LIMITS.maxQrFrames)
    throw new Error(
      `bundle needs ${String(total)} QR frames; limit is ${String(DEFAULT_LIMITS.maxQrFrames)}. Use a file instead.`,
    );
  const frames: string[] = [];
  for (let i = 0; i < total; i++)
    frames.push(
      `GRQ1|${transfer}|${String(i)}|${String(total)}|${digest}|${b64uEncode(bundle.subarray(i * chunk, (i + 1) * chunk))}`,
    );
  return frames;
}

/** Render one frame to a module matrix (true = dark), for canvases or tests. */
export function qrMatrix(frame: string): { size: number; dark: (x: number, y: number) => boolean } {
  const code = QRCode.create(frame, { errorCorrectionLevel: "M" });
  const { size, data } = code.modules;
  return { size, dark: (x, y) => data[y * size + x] === 1 };
}

/** RGBA pixels with a quiet zone, as a camera or screenshot would deliver. */
export function qrImage(
  frame: string,
  scale = 4,
  quiet = 4,
): { width: number; height: number; data: Uint8ClampedArray } {
  const m = qrMatrix(frame);
  const width = (m.size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (!m.dark(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const p = (((y + quiet) * scale + dy) * width + (x + quiet) * scale + dx) * 4;
          data[p] = 0;
          data[p + 1] = 0;
          data[p + 2] = 0;
        }
      }
    }
  }
  return { width, height: width, data };
}

/** Decode a QR code from RGBA pixels (camera frame or image). Returns null if none is found. */
export function decodeQrPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data ?? null;
}

export type FrameResult = "added" | "duplicate" | "ignored" | "malformed" | "complete";

export interface AssemblyProgress {
  transfer: string | null;
  received: number;
  total: number;
  missing: number[];
  malformed: number;
  startedAt: number | null;
}

/** Collects frames of one transfer; frames of other transfers are ignored once a transfer started. */
export class QrAssembler {
  private transfer: string | null = null;
  private digest = "";
  private total = 0;
  private chunks = new Map<number, Uint8Array>();
  private malformedCount = 0;
  private startedAt: number | null = null;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly maxMs = DEFAULT_LIMITS.maxTransferMs,
  ) {}

  push(text: string): FrameResult {
    const m = FRAME.exec(text.trim());
    if (!m) {
      this.malformedCount++;
      return "malformed";
    }
    const [, transfer = "", idx = "", tot = "", digest = "", chunk = ""] = m;
    const index = Number(idx);
    const total = Number(tot);
    if (total < 1 || total > DEFAULT_LIMITS.maxQrFrames || index >= total) {
      this.malformedCount++;
      return "malformed";
    }
    if (this.startedAt !== null && this.now() - this.startedAt > this.maxMs) this.reset();
    if (this.transfer === null) {
      this.transfer = transfer;
      this.digest = digest;
      this.total = total;
      this.startedAt = this.now();
    } else if (transfer !== this.transfer || digest !== this.digest || total !== this.total) {
      return "ignored";
    }
    if (this.chunks.has(index)) return this.complete() ? "complete" : "duplicate";
    let bytes: Uint8Array;
    try {
      bytes = b64uDecode(chunk);
    } catch {
      this.malformedCount++;
      return "malformed";
    }
    this.chunks.set(index, bytes);
    return this.complete() ? "complete" : "added";
  }

  complete(): boolean {
    return this.total > 0 && this.chunks.size === this.total;
  }

  progress(): AssemblyProgress {
    const missing: number[] = [];
    for (let i = 0; i < this.total && missing.length < 50; i++)
      if (!this.chunks.has(i)) missing.push(i);
    return {
      transfer: this.transfer,
      received: this.chunks.size,
      total: this.total,
      missing,
      malformed: this.malformedCount,
      startedAt: this.startedAt,
    };
  }

  /** Assembled bytes after the whole-transfer digest check. Throws when the digest does not match. */
  result(): Uint8Array {
    if (!this.complete()) throw new Error("transfer incomplete");
    const bytes = concatBytes(
      ...Array.from({ length: this.total }, (_, i) => this.chunks.get(i) ?? new Uint8Array(0)),
    );
    if (sha256Hex(bytes).slice(0, 16) !== this.digest) {
      this.reset();
      throw new Error("assembled QR data does not match its digest; rescan");
    }
    return bytes;
  }

  reset(): void {
    this.transfer = null;
    this.digest = "";
    this.total = 0;
    this.chunks = new Map();
    this.startedAt = null;
  }
}
