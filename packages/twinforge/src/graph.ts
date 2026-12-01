/**
 * Dependency analytics (R5). "A fails if B fails" when: A depends_on B, A powered_by B, or B feeds A.
 * `B backs_up C` protects C's dependents while B is up. Impact is the least fixpoint of
 *   down = failed ∪ { d | ∃ n ∈ deps(d): n ∈ down ∧ no backup of n is outside down },
 * computed with a worklist; each impacted entity gets one explanatory path from a failed root.
 */
import type { TwinModel } from "./model";
import type { Criticality } from "./schema";

export interface DependencyGraph {
  /** dependents.get(n): entities that fail if n fails. */
  dependents: ReadonlyMap<string, readonly string[]>;
  /** dependencies.get(d): entities d needs. */
  dependencies: ReadonlyMap<string, readonly string[]>;
  /** backups.get(n): entities that back up n. */
  backups: ReadonlyMap<string, readonly string[]>;
  /** backedUp.get(b): entities that b backs up. */
  backedUp: ReadonlyMap<string, readonly string[]>;
  nodes: readonly string[];
}

function add(map: Map<string, string[]>, k: string, v: string): void {
  const list = map.get(k) ?? [];
  if (!list.includes(v)) list.push(v);
  map.set(k, list);
}

export function dependencyGraph(model: Pick<TwinModel, "edges" | "entities">): DependencyGraph {
  const dependents = new Map<string, string[]>();
  const dependencies = new Map<string, string[]>();
  const backups = new Map<string, string[]>();
  const backedUp = new Map<string, string[]>();
  for (const e of model.edges) {
    if (e.rel === "depends_on" || e.rel === "powered_by") {
      add(dependents, e.dst, e.src);
      add(dependencies, e.src, e.dst);
    } else if (e.rel === "feeds") {
      add(dependents, e.src, e.dst);
      add(dependencies, e.dst, e.src);
    } else if (e.rel === "backs_up") {
      add(backups, e.dst, e.src);
      add(backedUp, e.src, e.dst);
    }
  }
  for (const m of [dependents, dependencies, backups, backedUp])
    for (const l of m.values()) l.sort();
  return { dependents, dependencies, backups, backedUp, nodes: [...model.entities.keys()].sort() };
}

export interface ImpactEntry {
  /** Path from a failed root to this entity (root first). */
  path: string[];
}

export interface ImpactResult {
  /** Entities that are down because of the failures (excluding the failed roots). */
  impacted: ReadonlyMap<string, ImpactEntry>;
  /** Dependents saved by a working backup: entity → protected dependency. */
  protectedBy: ReadonlyMap<string, string>;
}

export function impact(g: DependencyGraph, failed: Iterable<string>): ImpactResult {
  const down = new Set<string>();
  const parent = new Map<string, string>();
  const roots = new Set<string>();
  const queue: string[] = [];
  for (const f of failed) {
    if (down.has(f)) continue;
    down.add(f);
    roots.add(f);
    queue.push(f);
  }
  const covered = (n: string) => (g.backups.get(n) ?? []).some((b) => !down.has(b));
  for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
    // A backup going down may expose what it protected: re-examine those nodes' dependents.
    const toCheck = covered(n) ? [] : [n];
    for (const protectedNode of g.backedUp.get(n) ?? [])
      if (down.has(protectedNode) && !covered(protectedNode)) toCheck.push(protectedNode);
    for (const m of toCheck) {
      for (const d of g.dependents.get(m) ?? []) {
        if (down.has(d)) continue;
        down.add(d);
        parent.set(d, m);
        queue.push(d);
      }
    }
  }
  const impacted = new Map<string, ImpactEntry>();
  for (const d of [...down].sort()) {
    if (roots.has(d)) continue;
    const path = [d];
    let cur = parent.get(d);
    while (cur !== undefined) {
      path.unshift(cur);
      cur = parent.get(cur);
    }
    impacted.set(d, { path });
  }
  const protectedBy = new Map<string, string>();
  for (const n of down) {
    if (!covered(n)) continue;
    for (const d of g.dependents.get(n) ?? []) if (!down.has(d)) protectedBy.set(d, n);
  }
  return { impacted, protectedBy };
}

/** Entities n depends on, transitively (for "upstream" visualization). */
export function upstream(g: DependencyGraph, id: string): string[] {
  const seen = new Set<string>();
  const queue = [id];
  for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
    for (const d of g.dependencies.get(n) ?? []) {
      if (d === id || seen.has(d)) continue;
      seen.add(d);
      queue.push(d);
    }
  }
  return [...seen].sort();
}

/**
 * Separate root causes from consequential failures: a failed entity is consequential when the impact of the
 * other failures reaches it (it would be down anyway). Roots are the rest; `impacted` explains every
 * consequential failure and every other downstream entity from the roots.
 */
export function rootCauses(
  g: DependencyGraph,
  failed: Iterable<string>,
): { roots: string[]; impacted: ReadonlyMap<string, ImpactEntry> } {
  const f = new Set(failed);
  const primary = [...f].filter((x) => !upstream(g, x).some((u) => f.has(u)));
  const fromPrimary = impact(g, primary).impacted;
  const roots = [...f].filter((x) => !fromPrimary.has(x)).sort();
  return { roots, impacted: impact(g, roots).impacted };
}

export interface SpofEntry {
  id: string;
  impacted: number;
  critical: string[];
}

const SEVERE: readonly Criticality[] = ["high", "critical"];

/** Single points of failure: failure alone impacts at least one high/critical entity (R5.2). */
export function singlePointsOfFailure(model: TwinModel, g = dependencyGraph(model)): SpofEntry[] {
  const out: SpofEntry[] = [];
  for (const id of g.nodes) {
    const r = impact(g, [id]);
    const critical = [...r.impacted.keys()].filter((d) => {
      const c = model.entities.get(d)?.criticality;
      return c !== undefined && SEVERE.includes(c);
    });
    if (critical.length) out.push({ id, impacted: r.impacted.size, critical });
  }
  return out.sort((a, b) => b.impacted - a.impacted || (a.id < b.id ? -1 : 1));
}
