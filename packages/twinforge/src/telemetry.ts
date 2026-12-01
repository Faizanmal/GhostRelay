/**
 * Telemetry boundary (ADR 0013): readings are validated, deduplicated and kept in a local time-series store,
 * not in the ledger. `simulated` is mandatory on every reading (R2.1, P-SYS-4).
 */
import { z } from "zod";
import { IdentifierSchema } from "@ghostrelay/kernel/core";

export const QUALITIES = ["good", "uncertain", "bad"] as const;
export type Quality = (typeof QUALITIES)[number];

export const ReadingSchema = z
  .object({
    /** Stream id (`<entityId>.<metric>`). */
    s: IdentifierSchema,
    /** Source timestamp, ms on the twin clock. */
    t: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    /** Value in milli-units. */
    v: z.number().int().min(-1_000_000_000).max(1_000_000_000),
    q: z.enum(QUALITIES),
    simulated: z.boolean(),
  })
  .strict();
export type Reading = z.infer<typeof ReadingSchema>;

export const MAX_BATCH = 2000;

export type RejectReason =
  "schema" | "unknown-stream" | "duplicate" | "batch-limit" | "not-simulated";

export interface IngestResult {
  accepted: Reading[];
  rejected: { reason: RejectReason; detail: string }[];
}

export interface IngestOptions {
  /** Known stream ids; readings for other streams are rejected. */
  streams: ReadonlySet<string>;
  /**
   * Only simulated sources exist in this release; a reading claiming `simulated: false` is rejected unless a
   * verified real adapter enables it (R2, capability matrix: real adapters UNIMPLEMENTED).
   */
  allowReal?: boolean;
}

/** Validate a batch. Pure: duplicate detection against the store is done by `TelemetryStore.put`. */
export function validateBatch(raw: readonly unknown[], options: IngestOptions): IngestResult {
  const out: IngestResult = { accepted: [], rejected: [] };
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    if (i >= MAX_BATCH) {
      out.rejected.push({
        reason: "batch-limit",
        detail: `batch exceeds ${String(MAX_BATCH)} readings`,
      });
      return;
    }
    const parsed = ReadingSchema.safeParse(r);
    if (!parsed.success) {
      out.rejected.push({
        reason: "schema",
        detail: parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; "),
      });
      return;
    }
    const reading = parsed.data;
    if (!options.streams.has(reading.s)) {
      out.rejected.push({ reason: "unknown-stream", detail: reading.s });
      return;
    }
    if (!reading.simulated && options.allowReal !== true) {
      out.rejected.push({
        reason: "not-simulated",
        detail: `${reading.s}: no verified real adapter`,
      });
      return;
    }
    const key = `${reading.s}@${String(reading.t)}`;
    if (seen.has(key)) {
      out.rejected.push({ reason: "duplicate", detail: key });
      return;
    }
    seen.add(key);
    out.accepted.push(reading);
  });
  return out;
}

/** Local time-series store (memory for tests, IndexedDB in browsers). */
export interface TelemetryStore {
  /** Insert readings; returns those that were new (same stream + timestamp is a duplicate). */
  put(readings: readonly Reading[]): Promise<Reading[]>;
  /** Readings of a stream with from ≤ t ≤ to, ascending by t. */
  range(stream: string, from: number, to: number): Promise<Reading[]>;
  /** Latest reading at or before `at` (default: latest overall). */
  latest(stream: string, at?: number): Promise<Reading | null>;
  /** Delete readings older than `before`; returns the number removed. */
  prune(before: number): Promise<number>;
  count(): Promise<number>;
}

/** Sorted in-memory store. Binary search per stream. */
export class MemoryTelemetryStore implements TelemetryStore {
  private readonly byStream = new Map<string, Reading[]>();

  put(readings: readonly Reading[]): Promise<Reading[]> {
    const fresh: Reading[] = [];
    for (const r of readings) {
      const list = this.byStream.get(r.s) ?? [];
      const i = lowerBound(list, r.t);
      if (list[i]?.t === r.t) continue;
      list.splice(i, 0, r);
      this.byStream.set(r.s, list);
      fresh.push(r);
    }
    return Promise.resolve(fresh);
  }

  range(stream: string, from: number, to: number): Promise<Reading[]> {
    const list = this.byStream.get(stream) ?? [];
    return Promise.resolve(list.slice(lowerBound(list, from), lowerBound(list, to + 1)));
  }

  latest(stream: string, at = Number.MAX_SAFE_INTEGER): Promise<Reading | null> {
    const list = this.byStream.get(stream) ?? [];
    return Promise.resolve(list[lowerBound(list, at + 1) - 1] ?? null);
  }

  prune(before: number): Promise<number> {
    let removed = 0;
    for (const [s, list] of this.byStream) {
      const i = lowerBound(list, before);
      removed += i;
      this.byStream.set(s, list.slice(i));
    }
    return Promise.resolve(removed);
  }

  count(): Promise<number> {
    let n = 0;
    for (const list of this.byStream.values()) n += list.length;
    return Promise.resolve(n);
  }
}

function lowerBound(list: readonly Reading[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((list[mid]?.t ?? 0) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
