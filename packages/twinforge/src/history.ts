/**
 * Historical reconstruction (R7.5): fold the twin events whose twin-clock time `at` ≤ T, in linearization
 * order, through the same projector into a fresh projection. Read-only: nothing is appended, no effect runs.
 * Vector clocks are recomputed from prev/deps so concurrency detection matches the live fold.
 */
import {
  ProjectionEngine,
  compareLin,
  linRef,
  type EventRegistry,
  type ProjectedEvent,
  type Row,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import { TWIN_EVENT_TYPES } from "./events";
import type { RowSource } from "./model";
import { twinProjector } from "./projector";

const TWIN = new Set(TWIN_EVENT_TYPES);

export interface LedgerView {
  linearized(): SignedEvent[];
  eventStatus(id: string): string;
}

export interface Timeline {
  /** Twin events with vector clocks, in linearization order. */
  events: readonly ProjectedEvent[];
  /** Range of `at` over twin events. */
  from: number;
  to: number;
}

/** Prepare the twin events of a ledger once; reconstruct at many T cheaply. */
export function timeline(ledger: LedgerView, registry?: EventRegistry): Timeline {
  const all = ledger.linearized().filter((e) => ledger.eventStatus(e.id) === "VALID");
  all.sort((a, b) => compareLin(linRef(a), linRef(b)));
  const vcs = new Map<string, Record<string, number>>();
  const events: ProjectedEvent[] = [];
  let from = Number.MAX_SAFE_INTEGER;
  let to = 0;
  for (const e of all) {
    const vc: Record<string, number> = {};
    for (const parent of [e.header.prev, ...e.header.deps]) {
      if (!parent) continue;
      for (const [dev, seq] of Object.entries(vcs.get(parent) ?? {}))
        vc[dev] = Math.max(vc[dev] ?? 0, seq);
    }
    vc[e.header.dev] = Math.max(vc[e.header.dev] ?? 0, e.header.seq);
    vcs.set(e.id, vc);
    if (!TWIN.has(e.header.type)) continue;
    let payload = e.payload;
    if (registry) {
      const v = registry.validate(e.header.type, e.header.agg.type, e.header.schema, e.payload);
      if (v.kind !== "ok") continue;
      payload = v.payload;
    }
    const at = typeof payload["at"] === "number" ? payload["at"] : 0;
    from = Math.min(from, at);
    to = Math.max(to, at);
    events.push({ id: e.id, header: e.header, payload, vc });
  }
  return { events, from: events.length ? from : 0, to };
}

export class HistoricalView implements RowSource {
  constructor(
    private readonly engine: ProjectionEngine,
    readonly at: number,
    readonly eventCount: number,
  ) {}
  rows(table: string): Row[] {
    return this.engine.rows(table);
  }
  get(table: string, id: string): Row | undefined {
    return this.engine.row(table, id);
  }
  stateHash(): string {
    return this.engine.stateHash();
  }
}

/** Projection of the twin as recorded up to twin-clock time T. */
export function reconstructAt(tl: Timeline, t: number): HistoricalView {
  const engine = new ProjectionEngine([twinProjector], 1_000_000);
  const included = tl.events.filter((e) => {
    const at = e.payload["at"];
    return typeof at === "number" && at <= t;
  });
  engine.update(included, new Set());
  return new HistoricalView(engine, t, included.length);
}
