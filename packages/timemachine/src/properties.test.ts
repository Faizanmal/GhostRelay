/**
 * Property-based tests. Each run builds a random multi-device world (three writers, random partitions and
 * heals) on the real kernel, then checks TimeMachine against a naive reference implementation:
 *  P-TM-1  causal cut state equals a reference fold over the BFS closure (P-REPL-4)
 *  P-TM-2  damaged or foreign checkpoints never change a state
 *  P-TM-3  state is identical with checkpoints at any interval and from empty (P-REPL-3)
 *  P-TM-4  playback is ordered and deterministic
 *  P-TM-7  concurrency matches graph reachability and is symmetric
 *  P-TM-8  diff is antisymmetric and complete
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROJECTORS,
  ProjectionEngine,
  canonicalJson,
  defaultRegistry,
  sha256Hex,
  type Kernel,
  type ProjectedEvent,
} from "@ghostrelay/kernel/core";
import { CausalGraph } from "./causal";
import type { Axis } from "./cut";
import { CheckpointIndex } from "./checkpoints";
import { applyTableDiff, compareCuts, diffStates, artifactDigestOk } from "./diff";
import { Playback } from "./playback";
import { Cursor } from "./replay";
import { run, replayer, type Op } from "./test-support";

const opArb: fc.Arbitrary<Op> = fc.record({
  who: fc.integer({ min: 0, max: 2 }),
  action: fc.integer({ min: 0, max: 40 }),
  target: fc.integer({ min: 0, max: 40 }),
  choice: fc.integer({ min: 0, max: 40 }),
  sync: fc.boolean(),
});
const opsArb = fc.array(opArb, { minLength: 8, maxLength: 36 });
const RUNS = { numRuns: 20 };

/** Independent reference: closure by walking prev/deps, vector clocks by recursion, fresh engine, no cache. */
function referenceHash(
  kernel: Kernel,
  ids: readonly string[],
): { hash: string; closure: Set<string> } {
  const all = kernel.linearized();
  const byId = new Map(all.map((e) => [e.id, e]));
  const closure = new Set<string>();
  const stack = [...ids];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (closure.has(id)) continue;
    closure.add(id);
    const e = byId.get(id);
    if (!e) continue;
    if (e.header.prev) stack.push(e.header.prev);
    stack.push(...e.header.deps);
  }
  const memo = new Map<string, Record<string, number>>();
  const vcOf = (id: string): Record<string, number> => {
    const hit = memo.get(id);
    if (hit) return hit;
    const e = byId.get(id);
    const vc: Record<string, number> = {};
    if (e) {
      for (const p of [e.header.prev, ...e.header.deps]) {
        if (!p) continue;
        for (const [d, s] of Object.entries(vcOf(p))) vc[d] = Math.max(vc[d] ?? 0, s);
      }
      vc[e.header.dev] = Math.max(vc[e.header.dev] ?? 0, e.header.seq);
    }
    memo.set(id, vc);
    return vc;
  };
  const registry = defaultRegistry();
  const projected: ProjectedEvent[] = [];
  for (const e of all) {
    if (!closure.has(e.id) || kernel.eventStatus(e.id) !== "VALID") continue;
    const v = registry.validate(e.header.type, e.header.agg.type, e.header.schema, e.payload);
    if (v.kind === "ok")
      projected.push({ id: e.id, header: e.header, payload: v.payload, vc: vcOf(e.id) });
  }
  const engine = new ProjectionEngine(DEFAULT_PROJECTORS, 1_000_000);
  engine.update(projected, new Set());
  return { hash: engine.stateHash(), closure };
}

describe("P-TM-1 causal cut equals the reference fold", () => {
  it("for random worlds and random event selections", async () => {
    await fc.assert(
      fc.asyncProperty(
        opsArb,
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        async (ops, picks) => {
          const { kernel } = await run(ops);
          const { replayer: r, ledger } = replayer(kernel);
          const ids = picks.map((p) => ledger.events[p % ledger.events.length]?.id ?? "");
          const ref = referenceHash(kernel, ids);
          const resolved = r.resolve({ kind: "causal", ids });
          expect(new Set(resolved.events.map((e) => e.id))).toEqual(ref.closure);
          expect(r.stateAt(resolved).stateHash()).toBe(ref.hash);
          expect(r.stateFromScratch(resolved).stateHash()).toBe(ref.hash);
        },
      ),
      RUNS,
    );
  });

  it("the causal cut of a late event is a superset of the cut of its parents", async () => {
    await fc.assert(
      fc.asyncProperty(opsArb, async (ops) => {
        const { kernel } = await run(ops);
        const { replayer: r, ledger } = replayer(kernel);
        for (const e of ledger.events.slice(-5)) {
          const own = r.resolve({ kind: "causal", ids: [e.id] });
          for (const p of e.parents) {
            const parent = r.resolve({ kind: "causal", ids: [p] });
            for (const id of parent.ids) expect(own.ids.has(id)).toBe(true);
          }
        }
      }),
      RUNS,
    );
  });
});

describe("P-TM-3 checkpoint equivalence", () => {
  it("every position gives the same state at any checkpoint interval, warm or cold", async () => {
    await fc.assert(
      fc.asyncProperty(opsArb, fc.constantFrom(1, 3, 8, 64), async (ops, every) => {
        const { kernel } = await run(ops);
        const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: every });
        const n = ledger.events.length;
        r.warm();
        for (let k = 0; k <= n; k += Math.max(1, Math.floor(n / 7))) {
          const fast = r.stateAt({ kind: "position", k });
          const cold = r.stateFromScratch({ kind: "position", k });
          expect(fast.stateHash()).toBe(cold.stateHash());
        }
        expect(r.verify({ kind: "position", k: n }).ok).toBe(true);
        expect(r.head().stateHash()).toBe(kernel.stateHash());
      }),
      RUNS,
    );
  });

  it("a cursor walking forward and back equals cold folds", async () => {
    await fc.assert(
      fc.asyncProperty(
        opsArb,
        fc.array(fc.nat(), { minLength: 3, maxLength: 12 }),
        async (ops, walk) => {
          const { kernel } = await run(ops);
          const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: 4 });
          const c = new Cursor(r);
          for (const w of walk) {
            const k = w % (ledger.events.length + 1);
            expect(c.move({ kind: "position", k }).stateHash()).toBe(
              r.stateFromScratch({ kind: "position", k }).stateHash(),
            );
          }
        },
      ),
      RUNS,
    );
  });
});

describe("P-TM-2 damaged checkpoints", () => {
  it("never change a state, whatever is damaged", async () => {
    await fc.assert(
      fc.asyncProperty(
        opsArb,
        fc.constantFrom("state", "digest", "hash", "signature", "position"),
        async (ops, damage) => {
          const { kernel } = await run(ops);
          const clean = replayer(kernel, { checkpointEvery: 4 });
          clean.replayer.warm();
          const n = clean.ledger.events.length;
          const index = new CheckpointIndex();
          const victim = replayer(kernel, { checkpointEvery: 4, index });
          for (const ck of clean.replayer.index.drainNew()) {
            const bad = { ...ck };
            if (damage === "state") bad.state = `${ck.state} `;
            if (damage === "digest")
              bad.digest = ck.digest.startsWith("a")
                ? `b${ck.digest.slice(1)}`
                : `a${ck.digest.slice(1)}`;
            if (damage === "hash") bad.stateHash = "0".repeat(64);
            if (damage === "signature") bad.signature = "other@9";
            if (damage === "position") bad.position = ck.position + 4;
            index.restore(bad);
          }
          const got = victim.replayer.stateAt({ kind: "position", k: n }).stateHash();
          expect(got).toBe(kernel.stateHash());
          expect(got).toBe(clean.replayer.stateFromScratch({ kind: "position", k: n }).stateHash());
          if (damage === "state" || damage === "hash")
            expect(victim.replayer.stats.checkpointRejected).toBeGreaterThan(0);
        },
      ),
      RUNS,
    );
  });

  it("a checkpoint forged consistently with itself is caught by verify, and evidence folds ignore it", async () => {
    const ops = Array.from({ length: 30 }, (_, i) => ({
      who: i % 3,
      action: i,
      target: i,
      choice: i,
      sync: i % 5 === 0,
    }));
    const { kernel } = await run(ops);
    const clean = replayer(kernel, { checkpointEvery: 4 });
    clean.replayer.warm();
    const n = clean.ledger.events.length;
    const index = new CheckpointIndex();
    const victim = replayer(kernel, { checkpointEvery: 4, index });
    for (const ck of clean.replayer.index.drainNew()) {
      // Replace the state with an empty one and recompute its own hash so the engine's self-check passes.
      const state = JSON.stringify({ rm_assets: {} });
      index.restore({ ...ck, state, stateHash: sha256Hex(new TextEncoder().encode(state)) });
    }
    const verdict = victim.replayer.verify({ kind: "position", k: n });
    expect(victim.replayer.stateAt({ kind: "position", k: n }).stateHash()).not.toBe(
      kernel.stateHash(),
    );
    expect(verdict.ok).toBe(false);
    expect(victim.replayer.stateFromScratch({ kind: "position", k: n }).stateHash()).toBe(
      kernel.stateHash(),
    );
    const cmp = compareCuts(
      victim.replayer,
      { kind: "position", k: 0 },
      { kind: "position", k: n },
    );
    expect(cmp.b.stateHash()).toBe(kernel.stateHash());
  });
});
describe("P-TM-4 playback", () => {
  it("visits positions in order, seek equals stepping, and tick is deterministic", async () => {
    await fc.assert(
      fc.asyncProperty(
        opsArb,
        fc.constantFrom<Axis>("causal", "occurred", "observed", "received"),
        fc.array(fc.integer({ min: 1, max: 900 }), { minLength: 1, maxLength: 30 }),
        async (ops, axis, dts) => {
          const { kernel } = await run(ops);
          const receipts = new Map(
            kernel.linearized().map((e, i) => [e.id, 1_800_000_000_000 + i * 10] as const),
          );
          const { ledger } = replayer(kernel, {}, receipts);
          const a = new Playback(ledger, axis);
          const b = new Playback(ledger, axis);
          a.play();
          b.play();
          let last = 0;
          for (const dt of dts) {
            a.tick(dt);
            b.tick(dt);
            expect(a.position).toBe(b.position);
            expect(a.position).toBeGreaterThanOrEqual(last);
            last = a.position;
          }
          const c = new Playback(ledger, axis);
          for (let i = 0; i < a.position; i++) c.step();
          const d = new Playback(ledger, axis);
          d.seek(a.position);
          expect(c.cut()).toEqual(d.cut());
          expect(c.current()?.id).toBe(d.current()?.id);
          // Every axis order is total and contains each event once.
          expect(new Set(a.order.map((e) => e.id)).size).toBe(a.order.length);
        },
      ),
      RUNS,
    );
  });
});

describe("P-TM-7 concurrency", () => {
  it("matches graph reachability, is symmetric and irreflexive", async () => {
    await fc.assert(
      fc.asyncProperty(opsArb, async (ops) => {
        const { kernel } = await run(ops);
        const { ledger } = replayer(kernel);
        const g = new CausalGraph(ledger);
        const reach = new Map<string, Set<string>>();
        for (const e of ledger.events) {
          const set = new Set<string>();
          for (const p of e.parents) {
            set.add(p);
            for (const x of reach.get(p) ?? []) set.add(x);
          }
          reach.set(e.id, set);
        }
        const sample = ledger.events.filter((_, i) => i % 3 === 0).slice(0, 14);
        for (const a of sample) {
          expect(g.relation(a.id, a.id)).toBe("same");
          for (const b of sample) {
            if (a.id === b.id) continue;
            const aBeforeB = reach.get(b.id)?.has(a.id) ?? false;
            const bBeforeA = reach.get(a.id)?.has(b.id) ?? false;
            const rel = g.relation(a.id, b.id);
            expect(rel).toBe(aBeforeB ? "before" : bBeforeA ? "after" : "concurrent");
            const back = g.relation(b.id, a.id);
            expect(back).toBe(
              rel === "before" ? "after" : rel === "after" ? "before" : "concurrent",
            );
          }
        }
        for (const e of sample.slice(0, 4)) {
          const conc = new Set(g.concurrentWith(e.id).map((x) => x.id));
          const anc = new Set(g.ancestors(e.id).map((x) => x.id));
          const desc = new Set(g.descendants(e.id).map((x) => x.id));
          for (const id of conc) {
            expect(anc.has(id)).toBe(false);
            expect(desc.has(id)).toBe(false);
          }
          expect(conc.size + anc.size + desc.size + 1).toBe(ledger.events.length);
        }
      }),
      RUNS,
    );
  });

  it("reports concurrent same-aggregate events from different devices as conflicts", async () => {
    await fc.assert(
      fc.asyncProperty(opsArb, async (ops) => {
        const { kernel } = await run(ops);
        const { ledger } = replayer(kernel);
        const g = new CausalGraph(ledger);
        for (const c of g.conflicts(50)) {
          expect(g.relation(c.a, c.b)).toBe("concurrent");
          const a = ledger.byId.get(c.a);
          const b = ledger.byId.get(c.b);
          expect(a?.event.header.dev).not.toBe(b?.event.header.dev);
          expect(`${a?.event.header.agg.type ?? ""}:${a?.event.header.agg.id ?? ""}`).toBe(
            c.aggregate,
          );
        }
        // Layout is deterministic.
        expect(JSON.stringify(g.layout())).toBe(JSON.stringify(new CausalGraph(ledger).layout()));
      }),
      RUNS,
    );
  });
});

describe("P-TM-8 diff", () => {
  it("is antisymmetric, empty for equal cuts, and A plus diff equals B", async () => {
    await fc.assert(
      fc.asyncProperty(opsArb, fc.nat(), fc.nat(), async (ops, x, y) => {
        const { kernel } = await run(ops);
        const { replayer: r, ledger } = replayer(kernel);
        const n = ledger.events.length;
        const ka = x % (n + 1);
        const kb = y % (n + 1);
        const A = r.stateAt({ kind: "position", k: ka });
        const B = r.stateAt({ kind: "position", k: kb });
        const ab = diffStates(A, B);
        const ba = diffStates(B, A);
        expect(ab.summary.added).toBe(ba.summary.removed);
        expect(ab.summary.removed).toBe(ba.summary.added);
        expect(ab.summary.changed).toBe(ba.summary.changed);
        expect(diffStates(A, A).tables).toHaveLength(0);
        for (const t of B.tableNames()) {
          const rebuilt = applyTableDiff(
            A.rows(t),
            ab.tables.find((d) => d.table === t),
          );
          const key = (rows: readonly { id: string }[]) =>
            canonicalJson([...rows].sort((p, q) => (p.id < q.id ? -1 : 1)));
          expect(key(rebuilt)).toBe(key(B.rows(t)));
        }
        const cmp = compareCuts(r, { kind: "position", k: ka }, { kind: "position", k: kb });
        expect(artifactDigestOk(cmp.artifact)).toBe(true);
        expect(artifactDigestOk({ ...cmp.artifact, simulated: !cmp.artifact.simulated })).toBe(
          false,
        );
      }),
      RUNS,
    );
  });
});
