import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { Kernel, asText, defaultRegistry, type Row } from "@ghostrelay/kernel/core";
import { authorityAt } from "./authority";
import { compareCuts } from "./diff";
import { guardLedger } from "./guard";
import { prepare } from "./ledger";
import type { Lens } from "./lens";
import { Playback } from "./playback";
import {
  Fork,
  SIMULATED_LABEL,
  SYNTHETIC_DEVICE,
  compareAlternatives,
  overridesHash,
  type Override,
  type ScenarioDefinition,
} from "./scenario";
import { createSnapshot, verifySnapshot } from "./snapshots";
import { ANCHORS, WS, replayer, run, type Op } from "./test-support";
import { DEFAULT_PROJECTORS } from "@ghostrelay/kernel/core";
import { Replayer } from "./replay";

/** Assets 0..3 registered by one operator, then a few status changes. */
const OPS: Op[] = [
  ...[0, 1, 2, 3].map((t) => ({ who: 0, action: 0, target: t, choice: 0, sync: true })),
  { who: 1, action: 1, target: 1, choice: 1, sync: true },
  { who: 2, action: 1, target: 2, choice: 2, sync: false },
  { who: 0, action: 4, target: 0, choice: 0, sync: true },
];

interface View {
  out: number;
  degraded: number;
  statuses: Record<string, string>;
}

const assetLens: Lens<View> = {
  id: "test.assets",
  version: 1,
  evaluate(state) {
    const statuses: Record<string, string> = {};
    for (const r of state.rows("rm_assets")) statuses[r.id] = asText(r["status"]);
    const v = Object.values(statuses);
    return {
      out: v.filter((s) => s === "out_of_service").length,
      degraded: v.filter((s) => s === "degraded").length,
      statuses,
    };
  },
  metrics: (v) => ({ out_of_service: v.out, degraded: v.degraded }),
  score: (m) => (m["out_of_service"] ?? 0) * 10 + (m["degraded"] ?? 0),
  rankingRule: "10 x assets out of service + 1 x assets degraded; lower is better",
};

const setStatus = (asset: string, status: string, label = `${asset} ${status}`): Override => ({
  label,
  type: "asset.status.set",
  aggregate: { type: "asset", id: asset },
  payload: { status, reason: "what-if" },
});

let kernel: Kernel;
beforeAll(async () => {
  kernel = (await run(OPS)).kernel;
});

function setup(every = 4) {
  const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: every });
  return { r, ledger, fork: new Fork(r, defaultRegistry(), WS) };
}

const head = { kind: "position", k: 1_000_000 } as const;

describe("scenario branching", () => {
  it("applies overrides on a fork and labels everything SIMULATED", () => {
    const { fork } = setup();
    const def: ScenarioDefinition = {
      id: "s1",
      name: "Pump 1 fails",
      base: head,
      overrides: [setStatus("asset-1", "out_of_service")],
    };
    const r = fork.run(def, assetLens);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r.simulated).toBe(true);
    expect(r.label).toBe(SIMULATED_LABEL);
    expect(r.state.simulated).toBe(true);
    expect(r.base.simulated).toBe(false);
    expect(r.lens?.result.statuses["asset-1"]).toBe("out_of_service");
    expect(r.lens?.deltas["out_of_service"]).toBeGreaterThanOrEqual(0);
    expect(r.diff.summary.changed + r.diff.summary.added).toBeGreaterThan(0);
    expect(r.synthetic.every((s) => s.header.dev === SYNTHETIC_DEVICE)).toBe(true);
    expect(r.assumptions.join(" ")).toMatch(/SIMULATED/);
    expect(r.requiredRoles[0]?.roles.length).toBeGreaterThan(0);
  });

  it("rejects invalid overrides instead of running them", () => {
    const { fork } = setup();
    const bad: Override[] = [
      {
        label: "x",
        type: "no.such.event",
        aggregate: { type: "asset", id: "asset-1" },
        payload: {},
      },
      {
        label: "y",
        type: "asset.status.set",
        aggregate: { type: "task", id: "t" },
        payload: { status: "operational", reason: "" },
      },
      {
        label: "z",
        type: "asset.status.set",
        aggregate: { type: "asset", id: "asset-1" },
        payload: { status: "exploded", reason: "" },
      },
    ];
    const r = fork.run({ id: "bad", name: "bad", base: head, overrides: bad });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.index)).toEqual([0, 1, 2]);
  });

  it("is deterministic: same cut and overrides give the same outcome hash, labels excluded (P-TM-5)", () => {
    const a = setup(4);
    const b = setup(1024);
    const def = (name: string, label: string): ScenarioDefinition => ({
      id: "d",
      name,
      base: head,
      overrides: [
        setStatus("asset-2", "out_of_service", label),
        setStatus("asset-3", "degraded", label),
      ],
    });
    const r1 = a.fork.run(def("one", "L1"), assetLens);
    const r2 = a.fork.run(def("two", "L2"), assetLens);
    const r3 = b.fork.run(def("three", "L3"), assetLens);
    if (!r1.ok || !r2.ok || !r3.ok) throw new Error("scenario failed");
    expect(r1.outcomeHash).toBe(r2.outcomeHash);
    expect(r1.outcomeHash).toBe(r3.outcomeHash);
    const changed = a.fork.run(
      { ...def("x", "x"), overrides: [setStatus("asset-2", "operational")] },
      assetLens,
    );
    if (!changed.ok) throw new Error("scenario failed");
    expect(changed.outcomeHash).not.toBe(r1.outcomeHash);
    expect(overridesHash(def("a", "a").overrides)).toBe(overridesHash(def("b", "b").overrides));
  });

  it("leaves the base, the live kernel and other forks unchanged (P-TM-6)", () => {
    const guarded = guardLedger(kernel);
    const registry = defaultRegistry();
    const ledger = prepare(guarded.view, { registry });
    const r = new Replayer(ledger, {
      projectors: DEFAULT_PROJECTORS,
      registry,
      checkpointEvery: 4,
    });
    const fork = new Fork(r, registry, WS);
    const before = {
      hash: kernel.stateHash(),
      events: kernel.status().events,
      ids: kernel.linearized().map((e) => e.id),
      base: r.stateAt(head).stateHash(),
    };
    const A: ScenarioDefinition = {
      id: "A",
      name: "A",
      base: head,
      overrides: [setStatus("asset-0", "out_of_service")],
    };
    const B: ScenarioDefinition = {
      id: "B",
      name: "B",
      base: head,
      overrides: [setStatus("asset-0", "degraded"), setStatus("asset-2", "out_of_service")],
    };
    const a1 = fork.run(A, assetLens);
    const b1 = fork.run(B, assetLens);
    const a2 = fork.run(A, assetLens);
    if (!a1.ok || !b1.ok || !a2.ok) throw new Error("scenario failed");
    expect(a2.outcomeHash).toBe(a1.outcomeHash);
    expect(a1.outcomeHash).not.toBe(b1.outcomeHash);
    expect(a1.lens?.result.statuses["asset-0"]).toBe("out_of_service");
    expect(b1.lens?.result.statuses["asset-0"]).toBe("degraded");
    expect(r.stateAt(head).stateHash()).toBe(before.base);
    expect(a1.base.stateHash()).toBe(before.base);
    expect(kernel.stateHash()).toBe(before.hash);
    expect(kernel.status().events).toBe(before.events);
    expect(kernel.linearized().map((e) => e.id)).toEqual(before.ids);
    for (const s of a1.synthetic) expect(before.ids).not.toContain(s.id);
    expect(guarded.violations).toEqual([]);
    expect(new Set(guarded.calls)).toEqual(new Set(["linearized", "eventStatus"]));
  });

  it("the whole toolbox runs through a guard that refuses every other kernel member (P-REPL-2)", () => {
    const guarded = guardLedger(kernel);
    const registry = defaultRegistry();
    const ledger = prepare(guarded.view, { registry });
    const r = new Replayer(ledger, {
      projectors: DEFAULT_PROJECTORS,
      registry,
      checkpointEvery: 4,
    });
    r.warm();
    const fork = new Fork(r, registry, WS);
    const snap = createSnapshot(r, { id: "s", name: "s", cut: { kind: "position", k: 5 }, at: 1 });
    expect(verifySnapshot(r, snap).ok).toBe(true);
    compareCuts(r, { kind: "position", k: 3 }, head);
    const pb = new Playback(ledger, "occurred");
    pb.play();
    pb.tick(5000);
    authorityAt(r.resolve(head), ANCHORS);
    fork.run(
      { id: "s", name: "s", base: head, overrides: [setStatus("asset-1", "degraded")] },
      assetLens,
    );
    expect(guarded.violations).toEqual([]);
    const writers = Object.getOwnPropertyNames(Kernel.prototype).filter(
      (n) => n !== "constructor" && n !== "linearized" && n !== "eventStatus",
    );
    expect(writers).toContain("append");
    expect(writers).toContain("ingest");
    for (const name of writers) {
      const g = guardLedger(kernel);
      const target = g.view as unknown as Record<string, () => unknown>;
      expect(() => target[name]?.(), name).toThrow(/refused/);
      expect(g.violations).toEqual([name]);
    }
  });

  it("two forks of the same cut do not share mutable state", () => {
    const { fork } = setup();
    const mk = (id: string, s: string): ScenarioDefinition => ({
      id,
      name: id,
      base: head,
      overrides: [setStatus("asset-3", s)],
    });
    const a = fork.run(mk("a", "out_of_service"), assetLens);
    const b = fork.run(mk("b", "degraded"), assetLens);
    if (!a.ok || !b.ok) throw new Error("scenario failed");
    const rowOf = (rows: Row[], id: string) => rows.find((x) => x.id === id);
    expect(rowOf(a.state.rows("rm_assets"), "asset-3")?.["status"]).toBe("out_of_service");
    expect(rowOf(b.state.rows("rm_assets"), "asset-3")?.["status"]).toBe("degraded");
    expect(rowOf(a.base.rows("rm_assets"), "asset-3")?.["status"]).toBe(
      rowOf(b.base.rows("rm_assets"), "asset-3")?.["status"],
    );
    expect(Object.isFrozen(rowOf(a.state.rows("rm_assets"), "asset-3"))).toBe(true);
  });
});

describe("recovery alternatives", () => {
  it("ranks by the lens score, shows the rule, and is stable under input order", () => {
    const { fork } = setup();
    const mk = (id: string, name: string, overrides: Override[]): ScenarioDefinition => ({
      id,
      name,
      base: head,
      overrides,
    });
    const alts = [
      mk("none", "Do nothing", []),
      mk("fail2", "Lose two assets", [
        setStatus("asset-0", "out_of_service"),
        setStatus("asset-1", "out_of_service"),
      ]),
      mk("fail1", "Lose one asset", [setStatus("asset-0", "out_of_service")]),
      mk("bad", "Invalid", [
        {
          label: "?",
          type: "asset.status.set",
          aggregate: { type: "asset", id: "asset-0" },
          payload: { status: "nope", reason: "" },
        },
      ]),
    ];
    const c1 = compareAlternatives(fork, assetLens, alts);
    const c2 = compareAlternatives(fork, assetLens, [...alts].reverse());
    expect(c1.label).toBe("SIMULATED");
    expect(c1.rankingRule).toMatch(/lower is better/);
    const ranked = c1.rows.filter((r) => r.rank !== null).map((r) => r.definitionId);
    expect(ranked[0]).toBe("none");
    expect(ranked.indexOf("fail1")).toBeLessThan(ranked.indexOf("fail2"));
    expect(c1.rows.at(-1)?.ok).toBe(false);
    expect(c2.comparisonHash).toBe(c1.comparisonHash);
  });
});

describe("scenario properties", () => {
  it("random overrides: deterministic across checkpoint intervals and interleaving, base untouched", () => {
    const status = fc.constantFrom("operational", "degraded", "out_of_service");
    const override = fc.record({ asset: fc.integer({ min: 0, max: 3 }), status });
    fc.assert(
      fc.property(
        fc.array(override, { maxLength: 6 }),
        fc.array(override, { maxLength: 6 }),
        (xs, ys) => {
          const mk = (id: string, list: typeof xs): ScenarioDefinition => ({
            id,
            name: id,
            base: head,
            overrides: list.map((o) => setStatus(`asset-${String(o.asset)}`, o.status)),
          });
          const a = setup(3);
          const b = setup(64);
          const baseHash = a.r.stateAt(head).stateHash();
          const x1 = a.fork.run(mk("x", xs), assetLens);
          a.fork.run(mk("y", ys), assetLens);
          const x2 = b.fork.run(mk("x", xs), assetLens);
          const x3 = a.fork.run(mk("x", xs), assetLens);
          if (!x1.ok || !x2.ok || !x3.ok) throw new Error("scenario failed");
          expect(x2.outcomeHash).toBe(x1.outcomeHash);
          expect(x3.outcomeHash).toBe(x1.outcomeHash);
          expect(x1.baseHash).toBe(baseHash);
          expect(a.r.stateAt(head).stateHash()).toBe(baseHash);
          expect(kernel.stateHash()).toBe(baseHash);
        },
      ),
      { numRuns: 25 },
    );
  });
});
