import { describe, expect, it } from "vitest";
import { Cursor } from "./replay";
import { resolveCut } from "./cut";
import { guardLedger } from "./guard";
import { prepare } from "./ledger";
import { defaultRegistry } from "@ghostrelay/kernel/core";
import { run, replayer, type Op } from "./test-support";

const OPS: Op[] = Array.from({ length: 60 }, (_, i) => ({
  who: i % 3,
  action: i * 7 + 1,
  target: i * 3,
  choice: i,
  sync: i % 9 === 0,
}));

describe("historical reconstruction", () => {
  it("head state equals the live kernel state hash (P-REPL-1, P-REPL-4)", async () => {
    const { kernel } = await run(OPS);
    const { replayer: r, ledger } = replayer(kernel);
    expect(ledger.events.length).toBe(kernel.linearized().length);
    expect(r.head().stateHash()).toBe(kernel.stateHash());
    expect(r.stateFromScratch({ kind: "position", k: ledger.events.length }).stateHash()).toBe(
      kernel.stateHash(),
    );
  });

  it("position 0 is the empty projection and states grow with the position", async () => {
    const { kernel } = await run(OPS);
    const { replayer: r, ledger } = replayer(kernel);
    const empty = r.stateAt({ kind: "position", k: 0 });
    expect(empty.rows("rm_assets")).toHaveLength(0);
    expect(empty.meta.foldedCount).toBe(0);
    const half = r.stateAt({ kind: "position", k: Math.floor(ledger.events.length / 2) });
    expect(half.meta.eventCount).toBe(Math.floor(ledger.events.length / 2));
  });

  it("starts from a checkpoint and folds at most one interval after it (R3.2)", async () => {
    const { kernel } = await run(OPS);
    const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: 8 });
    r.warm();
    expect(r.index.size).toBeGreaterThan(3);
    const k = ledger.events.length - 3;
    const s = r.stateAt({ kind: "position", k });
    expect(s.meta.usedCheckpoint).not.toBeNull();
    expect(s.meta.foldedEvents).toBeLessThan(8);
    expect(s.stateHash()).toBe(r.stateFromScratch({ kind: "position", k }).stateHash());
  });

  it("a fold deposits checkpoints that later cuts reuse", async () => {
    const { kernel } = await run(OPS);
    const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: 8 });
    const k = ledger.events.length;
    const first = r.stateAt({ kind: "position", k });
    expect(first.meta.usedCheckpoint).toBeNull();
    expect(r.stats.deposited).toBeGreaterThan(0);
    const second = r.stateAt({ kind: "position", k });
    expect(second.meta.usedCheckpoint).not.toBeNull();
    expect(second.stateHash()).toBe(first.stateHash());
  });

  it("cursor stepping forward appends, backward restarts, and both match a cold fold", async () => {
    const { kernel } = await run(OPS);
    const { replayer: r, ledger } = replayer(kernel, { checkpointEvery: 8 });
    const c = new Cursor(r);
    const n = ledger.events.length;
    for (let k = 0; k <= n; k += 5) {
      expect(c.move({ kind: "position", k }).stateHash()).toBe(
        r.stateFromScratch({ kind: "position", k }).stateHash(),
      );
    }
    expect(c.moves.appended).toBeGreaterThan(0);
    for (let k = n; k >= 0; k -= 7) {
      expect(c.move({ kind: "position", k }).stateHash()).toBe(
        r.stateFromScratch({ kind: "position", k }).stateHash(),
      );
    }
    expect(c.moves.restarted).toBeGreaterThan(0);
  });

  it("a causal cut is closed under causal past and independent of late events", async () => {
    const { kernel } = await run(OPS);
    const { ledger, replayer: r } = replayer(kernel);
    const target = ledger.events[Math.floor(ledger.events.length / 2)];
    if (!target) throw new Error("empty ledger");
    const cut = resolveCut(ledger, { kind: "causal", ids: [target.id] });
    for (const e of cut.events) for (const p of e.parents) expect(cut.ids.has(p)).toBe(true);
    expect(cut.ids.has(target.id)).toBe(true);
    const state = r.stateAt(cut);
    expect(state.meta.semantics.stableUnderLateEvents).toBe(true);
  });

  it("only reads the ledger: no other kernel member is touched (P-REPL-2)", async () => {
    const { kernel } = await run(OPS);
    const before = { hash: kernel.stateHash(), events: kernel.status().events };
    const guarded = guardLedger(kernel);
    const ledger = prepare(guarded.view, { registry: defaultRegistry() });
    expect(ledger.events.length).toBe(before.events);
    expect(guarded.violations).toEqual([]);
    expect(new Set(guarded.calls)).toEqual(new Set(["linearized", "eventStatus"]));
    expect(kernel.stateHash()).toBe(before.hash);
    expect(kernel.status().events).toBe(before.events);
  });

  it("the guard refuses writes", async () => {
    const { kernel } = await run(OPS.slice(0, 5));
    const g = guardLedger(kernel);
    const unsafe = g.view as unknown as {
      append: (c: unknown) => unknown;
      ingest: (e: unknown[]) => unknown;
    };
    expect(() => unsafe.append({})).toThrow(/refused/);
    expect(() => unsafe.ingest([])).toThrow(/refused/);
    expect(g.violations).toEqual(["append", "ingest"]);
  });
});
