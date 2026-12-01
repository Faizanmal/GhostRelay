/**
 * Read-only view of the ledger and its preparation for reconstruction (design: "Read-only by construction").
 *
 * `LedgerView` is the only way TimeMachine touches the ledger. It has no write method, so a fork cannot write.
 * `prepare` derives, once, everything reconstruction needs: upcast payloads (P-REPL-5), vector clocks
 * recomputed from prev/deps (so concurrency matches the live fold), status, and the time axes.
 */
import {
  compareLin,
  linRef,
  mergeClocks,
  type EventRegistry,
  type ProjectedEvent,
  type SignedEvent,
  type VectorClock,
} from "@ghostrelay/kernel/core";

export interface LedgerView {
  /** Accepted events in linearization order. */
  linearized(): SignedEvent[];
  /** VALID or SUSPECT for accepted events. */
  eventStatus(id: string): string;
}

export type EventStatus = "VALID" | "SUSPECT";

/** `payload.<key>` for an author claim found in the payload, `wall` when only the header clock exists. */
export type OccurredSource = `payload.${string}` | "wall";

export interface PreparedEvent {
  id: string;
  event: SignedEvent;
  status: EventStatus;
  /** Index in the full linearization of accepted events (the timeline order). */
  linIndex: number;
  /** Vector clock including the event itself. */
  vc: VectorClock;
  /** prev and deps that exist in the ledger view. */
  parents: readonly string[];
  /** Payload upcast to the current schema; null when the type is unknown or not projectable. */
  projected: ProjectedEvent | null;
  /** Author's claim of when it happened. */
  occurredAt: number;
  occurredSource: OccurredSource;
  /** Authoring device's advisory wall clock (`header.wall`). */
  observedAt: number;
  lamport: number;
  /** First time this node held the event, or null when unknown (see ReceiptRecorder). */
  receivedAt: number | null;
}

export interface PrepareOptions {
  registry: EventRegistry;
  /** Payload keys tried in order for the occurrence claim. */
  occurredKeys?: readonly string[];
  /** Receipt times by event id; null means known-but-unknown. */
  receipts?: ReadonlyMap<string, number | null>;
}

export const DEFAULT_OCCURRED_KEYS: readonly string[] = ["occurredAt", "at"];

export interface PreparedLedger {
  readonly events: readonly PreparedEvent[];
  readonly byId: ReadonlyMap<string, PreparedEvent>;
  readonly children: ReadonlyMap<string, readonly string[]>;
  readonly occurredKeys: readonly string[];
  /** Highest Lamport value in the ledger view. */
  readonly maxLamport: number;
  /** Largest `header.wall` in the ledger view. */
  readonly maxWall: number;
  /** Distinct occurrence sources present, sorted. */
  readonly sources: readonly OccurredSource[];
  get(id: string): PreparedEvent | undefined;
}

function occurrenceOf(
  payload: Record<string, unknown>,
  wall: number,
  keys: readonly string[],
): { at: number; source: OccurredSource } {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)
      return { at: v, source: `payload.${k}` };
  }
  return { at: wall, source: "wall" };
}

export function prepare(ledger: LedgerView, options: PrepareOptions): PreparedLedger {
  const keys = options.occurredKeys ?? DEFAULT_OCCURRED_KEYS;
  const accepted = ledger
    .linearized()
    .filter((e) => {
      const s = ledger.eventStatus(e.id);
      return s === "VALID" || s === "SUSPECT";
    })
    .sort((a, b) => compareLin(linRef(a), linRef(b)));
  const byId = new Map<string, PreparedEvent>();
  const children = new Map<string, string[]>();
  const events: PreparedEvent[] = [];
  const sources = new Set<OccurredSource>();
  let maxLamport = 0;
  let maxWall = 0;
  for (const e of accepted) {
    const parents = [e.header.prev, ...e.header.deps].filter(
      (p): p is string => p !== null && byId.has(p),
    );
    const vc = mergeClocks(
      parents.map((p) => byId.get(p)?.vc ?? {}),
      { dev: e.header.dev, seq: e.header.seq },
    );
    const validated = options.registry.validate(
      e.header.type,
      e.header.agg.type,
      e.header.schema,
      e.payload,
    );
    const payload = validated.kind === "ok" ? validated.payload : e.payload;
    const occ = occurrenceOf(payload, e.header.wall, keys);
    const status = ledger.eventStatus(e.id) === "SUSPECT" ? "SUSPECT" : "VALID";
    const p: PreparedEvent = {
      id: e.id,
      event: e,
      status,
      linIndex: events.length,
      vc,
      parents,
      projected:
        validated.kind === "ok"
          ? { id: e.id, header: e.header, payload: validated.payload, vc }
          : null,
      occurredAt: occ.at,
      occurredSource: occ.source,
      observedAt: e.header.wall,
      lamport: e.header.lamport,
      receivedAt: options.receipts?.get(e.id) ?? null,
    };
    byId.set(e.id, p);
    events.push(p);
    sources.add(occ.source);
    maxLamport = Math.max(maxLamport, e.header.lamport);
    maxWall = Math.max(maxWall, e.header.wall);
    for (const parent of parents) {
      const list = children.get(parent) ?? [];
      list.push(e.id);
      children.set(parent, list);
    }
  }
  return {
    events,
    byId,
    children,
    occurredKeys: keys,
    maxLamport,
    maxWall,
    sources: [...sources].sort(),
    get: (id) => byId.get(id),
  };
}
