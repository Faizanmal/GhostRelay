/**
 * The four time axes (requirements R2). They are separate fields and are never derived from each other.
 *
 *  occurrence  author's claim of when it happened (payload field or header wall)       claim
 *  observation `header.wall`, the authoring device's advisory clock                     claim
 *  causal      Lamport, vector clock, linearization position                            trusted order
 *  receipt     when this node first held the event, measured locally, never signed      local measurement
 */
import type { LedgerView, PreparedEvent, PreparedLedger } from "./ledger";

export interface TimeThresholds {
  /** |occurrence − observation| above this is flagged `skew`. */
  skewMs: number;
  /** receipt − observation above this is flagged `late`. */
  lateMs: number;
}

export const DEFAULT_THRESHOLDS: TimeThresholds = { skewMs: 5 * 60_000, lateMs: 5 * 60_000 };

export interface TimeFlags {
  skew: boolean;
  late: boolean;
  /** The event claims to have occurred before one of its direct causal parents with the same clock source. */
  inversion: boolean;
}

export function flagsOf(
  ledger: PreparedLedger,
  e: PreparedEvent,
  t: TimeThresholds = DEFAULT_THRESHOLDS,
): TimeFlags {
  const skew = Math.abs(e.occurredAt - e.observedAt) > t.skewMs;
  const late = e.receivedAt !== null && e.receivedAt - e.observedAt > t.lateMs;
  let inversion = false;
  for (const pid of e.parents) {
    const p = ledger.byId.get(pid);
    // Different clock sources (a simulator clock against a wall clock) are not comparable.
    if (p?.occurredSource === e.occurredSource && e.occurredAt < p.occurredAt) {
      inversion = true;
      break;
    }
  }
  return { skew, late, inversion };
}

export const hasAnomaly = (f: TimeFlags): boolean => f.skew || f.late || f.inversion;

export interface EventTimes {
  occurredAt: number;
  occurredSource: string;
  observedAt: number;
  lamport: number;
  linIndex: number;
  receivedAt: number | null;
  flags: TimeFlags;
}

export function timesOf(
  ledger: PreparedLedger,
  e: PreparedEvent,
  t: TimeThresholds = DEFAULT_THRESHOLDS,
): EventTimes {
  return {
    occurredAt: e.occurredAt,
    occurredSource: e.occurredSource,
    observedAt: e.observedAt,
    lamport: e.lamport,
    linIndex: e.linIndex,
    receivedAt: e.receivedAt,
    flags: flagsOf(ledger, e, t),
  };
}

/** Marker entry holding the time recording began. Not an event id (event ids are 64 hex characters). */
export const BASELINE_KEY = "__recording_began__";

/** Where receipt times are kept. null = the event was already present when recording began. */
export interface ReceiptSink {
  load(): Promise<Map<string, number | null>>;
  put(entries: readonly { id: string; at: number | null }[]): Promise<void>;
}

/**
 * Stamps the time this node first held each event. The kernel does not keep one, so the recorder observes
 * `linearized()` after every kernel notification. Events present when recording first starts get `null`
 * ("unknown"), never the time recording started, because that would be a false claim.
 */
export class ReceiptRecorder {
  private known = new Map<string, number | null>();
  private loaded = false;
  constructor(
    private readonly ledger: Pick<LedgerView, "linearized">,
    private readonly sink: ReceiptSink,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  async load(): Promise<ReadonlyMap<string, number | null>> {
    if (!this.loaded) {
      this.known = await this.sink.load();
      this.loaded = true;
    }
    return this.known;
  }

  /** Stamp events not seen before. Returns how many were new. */
  async observe(): Promise<number> {
    await this.load();
    const fresh: { id: string; at: number | null }[] = [];
    const now = Math.max(0, Math.trunc(this.clock()));
    const first = !this.known.has(BASELINE_KEY);
    if (first) {
      this.known.set(BASELINE_KEY, now);
      fresh.push({ id: BASELINE_KEY, at: now });
    }
    let added = 0;
    for (const e of this.ledger.linearized()) {
      if (this.known.has(e.id)) continue;
      const at = first ? null : now;
      this.known.set(e.id, at);
      fresh.push({ id: e.id, at });
      added++;
    }
    if (fresh.length) await this.sink.put(fresh);
    return added;
  }

  /** When recording began; receipt times exist only for events first seen after this. */
  recordingSince(): number | null {
    return this.known.get(BASELINE_KEY) ?? null;
  }

  receipts(): ReadonlyMap<string, number | null> {
    return this.known;
  }
}
