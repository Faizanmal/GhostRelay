/**
 * Causal dependency analysis (requirements R5). Edges are the signed `prev` and `deps` references. Concurrency
 * comes from vector clocks recomputed from those references: a is before b iff a is in b's causal past.
 */
import { concurrent, happenedBefore } from "./cut";
import type { PreparedEvent, PreparedLedger } from "./ledger";

export type Relation = "same" | "before" | "after" | "concurrent";

export interface LayoutNode {
  id: string;
  /** Column: longest path from a root within the shown set. */
  x: number;
  /** Row: index of the authoring device within the shown set. */
  y: number;
  dev: string;
}

export interface LayoutEdge {
  from: string;
  to: string;
  /** `prev` is the author's own chain, `dep` a cross-device dependency. */
  kind: "prev" | "dep";
}

export interface CausalLayout {
  nodes: readonly LayoutNode[];
  edges: readonly LayoutEdge[];
  devices: readonly string[];
  width: number;
}

export interface Conflict {
  aggregate: string;
  a: string;
  b: string;
}

export class CausalGraph {
  constructor(private readonly ledger: PreparedLedger) {}

  private need(id: string): PreparedEvent {
    const e = this.ledger.byId.get(id);
    if (!e) throw new Error(`unknown event ${id}`);
    return e;
  }

  relation(aId: string, bId: string): Relation {
    const a = this.need(aId);
    const b = this.need(bId);
    if (a.id === b.id) return "same";
    if (happenedBefore(a, b)) return "before";
    if (happenedBefore(b, a)) return "after";
    return "concurrent";
  }

  /** Events in the causal past of `id` (excluding itself), in timeline order. */
  ancestors(id: string): PreparedEvent[] {
    const e = this.need(id);
    return this.ledger.events.filter((x) => happenedBefore(x, e));
  }

  /** Events that have `id` in their causal past, in timeline order. */
  descendants(id: string): PreparedEvent[] {
    const e = this.need(id);
    return this.ledger.events.filter((x) => happenedBefore(e, x));
  }

  /** Events neither before nor after `id`. */
  concurrentWith(id: string): PreparedEvent[] {
    const e = this.need(id);
    return this.ledger.events.filter((x) => concurrent(e, x));
  }

  /** Direct parents (prev and deps) and direct children. */
  neighbors(id: string): { parents: string[]; children: string[] } {
    const e = this.need(id);
    return { parents: [...e.parents], children: [...(this.ledger.children.get(id) ?? [])] };
  }

  /**
   * Pairs of concurrent events on the same aggregate: candidates for a conflict that the projector's policy
   * resolved (multi-value registers, disputed results) or that a person should look at.
   */
  conflicts(limit = 200, within?: ReadonlySet<string>): Conflict[] {
    const byAgg = new Map<string, PreparedEvent[]>();
    for (const e of this.ledger.events) {
      if (within && !within.has(e.id)) continue;
      const k = `${e.event.header.agg.type}:${e.event.header.agg.id}`;
      const list = byAgg.get(k) ?? [];
      list.push(e);
      byAgg.set(k, list);
    }
    const out: Conflict[] = [];
    for (const [aggregate, list] of [...byAgg].sort(([a], [b]) => (a < b ? -1 : 1))) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          if (a && b && a.event.header.dev !== b.event.header.dev && concurrent(a, b)) {
            out.push({ aggregate, a: a.id, b: b.id });
            if (out.length >= limit) return out;
          }
        }
      }
    }
    return out;
  }

  /**
   * Deterministic layered layout of a set of events (all events when omitted). Same input, same output.
   * Edges whose endpoints are not both shown are omitted.
   */
  layout(ids?: readonly string[]): CausalLayout {
    const shown = ids
      ? this.ledger.events.filter((e) => ids.includes(e.id))
      : [...this.ledger.events];
    const set = new Set(shown.map((e) => e.id));
    const devices = [...new Set(shown.map((e) => e.event.header.dev))].sort();
    const x = new Map<string, number>();
    const edges: LayoutEdge[] = [];
    for (const e of shown) {
      let col = 0;
      for (const pid of e.parents) {
        if (!set.has(pid)) continue;
        col = Math.max(col, (x.get(pid) ?? 0) + 1);
        edges.push({
          from: pid,
          to: e.id,
          kind: pid === e.event.header.prev ? "prev" : "dep",
        });
      }
      x.set(e.id, col);
    }
    const nodes = shown.map((e) => ({
      id: e.id,
      x: x.get(e.id) ?? 0,
      y: devices.indexOf(e.event.header.dev),
      dev: e.event.header.dev,
    }));
    return { nodes, edges, devices, width: Math.max(0, ...nodes.map((n) => n.x)) + 1 };
  }

  /** Event, its ancestors within `depth` hops and descendants within `depth` hops. */
  neighborhood(id: string, depth = 3): string[] {
    this.need(id);
    const seen = new Set<string>([id]);
    for (const dir of ["up", "down"] as const) {
      let frontier = [id];
      for (let d = 0; d < depth; d++) {
        const next: string[] = [];
        for (const n of frontier) {
          const { parents, children } = this.neighbors(n);
          for (const m of dir === "up" ? parents : children) {
            if (!seen.has(m)) {
              seen.add(m);
              next.push(m);
            }
          }
        }
        frontier = next;
      }
    }
    return this.ledger.events.filter((e) => seen.has(e.id)).map((e) => e.id);
  }
}
