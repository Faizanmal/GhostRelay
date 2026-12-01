/** Impact analysis against a reference fixpoint (R5.1, AC-TW-2) and SPOF detection (R5.2). */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dependencyGraph, impact, singlePointsOfFailure, upstream } from "./graph";
import type { TwinEdge, TwinEntity, TwinModel } from "./model";
import { RELATIONS, type Relation } from "./schema";
import { demoModel } from "./seed";

function model(
  n: number,
  edges: [number, Relation, number][],
  crit = new Set<number>(),
): TwinModel {
  const entities = new Map<string, TwinEntity>();
  for (let i = 0; i < n; i++) {
    entities.set(`n${String(i)}`, {
      id: `n${String(i)}`,
      kind: "drive",
      name: `n${String(i)}`,
      tag: `N${String(i)}`,
      zoneId: null,
      position: { x: 0, y: 0, z: 0 },
      rotationDeg: 0,
      model: "drive",
      criticality: crit.has(i) ? "critical" : "low",
      props: {},
      streams: [],
      physicalAssetId: null,
      retired: false,
      conflicts: [],
      warnings: [],
      assertion: null,
      history: [],
      definedBy: "t",
    });
  }
  const list: TwinEdge[] = edges
    .filter(([a, , b]) => a !== b)
    .map(([a, rel, b]) => ({
      id: `${rel}:n${String(a)}:n${String(b)}`,
      src: `n${String(a)}`,
      rel,
      dst: `n${String(b)}`,
    }));
  return { entities, edges: list, hiddenEdges: [], streams: new Map() };
}

/** Reference: recompute the whole down set until nothing changes (naive least fixpoint). */
function reference(m: TwinModel, failed: readonly string[]): Set<string> {
  const deps = new Map<string, string[]>();
  const backups = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, k: string, v: string) =>
    map.set(k, [...(map.get(k) ?? []), v]);
  for (const e of m.edges) {
    if (e.rel === "depends_on" || e.rel === "powered_by") add(deps, e.src, e.dst);
    if (e.rel === "feeds") add(deps, e.dst, e.src);
    if (e.rel === "backs_up") add(backups, e.dst, e.src);
  }
  const down = new Set(failed);
  for (let changed = true; changed;) {
    changed = false;
    for (const id of m.entities.keys()) {
      if (down.has(id)) continue;
      const fails = (deps.get(id) ?? []).some(
        (n) => down.has(n) && (backups.get(n) ?? []).every((b) => down.has(b)),
      );
      if (fails) {
        down.add(id);
        changed = true;
      }
    }
  }
  for (const f of failed) down.delete(f);
  return down;
}

const arbGraph = fc.integer({ min: 2, max: 14 }).chain((n) =>
  fc.record({
    n: fc.constant(n),
    edges: fc.array(
      fc.tuple(
        fc.integer({ min: 0, max: n - 1 }),
        fc.constantFrom<Relation>(...RELATIONS),
        fc.integer({ min: 0, max: n - 1 }),
      ),
      { maxLength: n * 3 },
    ),
    failed: fc.uniqueArray(fc.integer({ min: 0, max: n - 1 }), { minLength: 1, maxLength: 3 }),
  }),
);

describe("impact analysis", () => {
  it("matches the reference fixpoint on generated graphs (cycles and backups included)", () => {
    fc.assert(
      fc.property(arbGraph, ({ n, edges, failed }) => {
        const m = model(n, edges);
        const f = failed.map((i) => `n${String(i)}`);
        const r = impact(dependencyGraph(m), f);
        expect(new Set(r.impacted.keys())).toEqual(reference(m, f));
      }),
      { numRuns: 500 },
    );
  });

  it("every explanation path starts at a failed root and follows dependency edges", () => {
    fc.assert(
      fc.property(arbGraph, ({ n, edges, failed }) => {
        const m = model(n, edges);
        const g = dependencyGraph(m);
        const f = failed.map((i) => `n${String(i)}`);
        for (const [id, entry] of impact(g, f).impacted) {
          expect(f).toContain(entry.path[0]);
          expect(entry.path.at(-1)).toBe(id);
          for (let i = 0; i + 1 < entry.path.length; i++)
            expect(g.dependents.get(entry.path[i]!) ?? []).toContain(entry.path[i + 1]);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("a working backup protects dependents; a failed backup does not", () => {
    const m = model(4, [
      [0, "powered_by", 1],
      [2, "backs_up", 1],
      [2, "powered_by", 3],
    ]);
    const g = dependencyGraph(m);
    expect([...impact(g, ["n1"]).impacted.keys()]).toEqual([]);
    expect(impact(g, ["n1"]).protectedBy.get("n0")).toBe("n1");
    expect([...impact(g, ["n1", "n3"]).impacted.keys()].sort()).toEqual(["n0", "n2"]);
  });
});

describe("demo twin analytics", () => {
  const m = demoModel();
  const g = dependencyGraph(m);

  it("a transformer failure takes down both MCCs and the whole line; the UPS keeps the network board's loads up", () => {
    const r = impact(g, ["tx-01"]);
    for (const id of [
      "mcc-a",
      "mcc-b",
      "dr-01",
      "dr-04",
      "srt-01",
      "cv-08",
      "pal-01",
      "db-aux",
      "cmp-01",
    ])
      expect(r.impacted.has(id), id).toBe(true);
    // DB-NET loses supply but UPS-01 backs it up; gateways and APs stay up.
    expect(r.impacted.has("db-net")).toBe(true);
    for (const id of ["gw-01", "ap-02", "gate-01"]) expect(r.impacted.has(id), id).toBe(false);
    expect(r.impacted.get("pal-01")?.path[0]).toBe("tx-01");
  });

  it("upstream of a conveyor includes its drive, MCC and the power chain", () => {
    const up = upstream(g, "cv-03");
    for (const id of ["dr-02", "mcc-a", "tx-01", "swg-01", "feed-01", "cv-01", "cv-02"])
      expect(up).toContain(id);
  });

  it("finds the single points of failure: feed, switchgear, transformer, MCCs, sorter", () => {
    const spof = singlePointsOfFailure(m, g).map((s) => s.id);
    for (const id of ["feed-01", "swg-01", "tx-01", "mcc-a", "mcc-b", "srt-01", "dr-01"])
      expect(spof, id).toContain(id);
    // AP-02 is backed up by AP-03, so the vehicles do not make it a SPOF.
    expect(spof).not.toContain("ap-02");
    expect(spof).not.toContain("rk-01");
  });
});
