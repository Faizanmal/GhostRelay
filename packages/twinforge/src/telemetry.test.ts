/** Ingest validation (R2.1, R2.2), store contract on memory and IndexedDB (fake-indexeddb), simulator (R3.1). */
import "fake-indexeddb/auto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DexieTelemetryStore } from "./dexie-store";
import { demoModel } from "./seed";
import { Simulator, type ScenarioRun } from "./simulator";
import {
  MAX_BATCH,
  MemoryTelemetryStore,
  validateBatch,
  type Reading,
  type TelemetryStore,
} from "./telemetry";

const streams = new Set(["a.temperature", "b.power"]);
const r = (s: string, t: number, v = 1000, simulated = true): Reading => ({
  s,
  t,
  v,
  q: "good",
  simulated,
});

describe("ingest validation", () => {
  it("requires the simulated flag, integer values and known streams", () => {
    const out = validateBatch(
      [
        r("a.temperature", 1),
        { s: "a.temperature", t: 2, v: 1, q: "good" }, // missing simulated
        { ...r("a.temperature", 3), v: 21.5 }, // float
        r("x.unknown", 4),
        r("a.temperature", 1), // duplicate in batch
        r("b.power", 5, 1, false), // real reading without a verified adapter
        { ...r("b.power", 6), extra: 1 }, // unknown key
      ],
      { streams },
    );
    expect(out.accepted).toEqual([r("a.temperature", 1)]);
    expect(out.rejected.map((x) => x.reason)).toEqual([
      "schema",
      "schema",
      "unknown-stream",
      "duplicate",
      "not-simulated",
      "schema",
    ]);
  });

  it("bounds batch size", () => {
    const big = Array.from({ length: MAX_BATCH + 5 }, (_, i) => r("a.temperature", i));
    const out = validateBatch(big, { streams });
    expect(out.accepted).toHaveLength(MAX_BATCH);
    expect(out.rejected.filter((x) => x.reason === "batch-limit")).toHaveLength(5);
  });
});

function contract(name: string, make: () => TelemetryStore) {
  describe(`telemetry store contract: ${name}`, () => {
    it("deduplicates, answers ranges and latest, prunes", async () => {
      const store = make();
      expect(
        await store.put([r("a.temperature", 10), r("a.temperature", 20), r("b.power", 15)]),
      ).toHaveLength(3);
      expect(await store.put([r("a.temperature", 10, 5), r("a.temperature", 30)])).toEqual([
        r("a.temperature", 30),
      ]);
      expect((await store.range("a.temperature", 10, 25)).map((x) => x.t)).toEqual([10, 20]);
      expect((await store.latest("a.temperature"))?.t).toBe(30);
      expect((await store.latest("a.temperature", 25))?.t).toBe(20);
      expect(await store.latest("a.temperature", 5)).toBeNull();
      expect(await store.count()).toBe(4);
      expect(await store.prune(20)).toBe(2);
      expect((await store.range("a.temperature", 0, 100)).map((x) => x.t)).toEqual([20, 30]);
    });

    it("range equals a sorted filter of everything stored (property)", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(fc.integer({ min: 0, max: 500 }), { maxLength: 60 }),
          fc.integer({ min: 0, max: 500 }),
          fc.integer({ min: 0, max: 500 }),
          async (ts, x, y) => {
            const store = make();
            await store.put(ts.map((t) => r("a.temperature", t)));
            const [from, to] = x <= y ? [x, y] : [y, x];
            const got = (await store.range("a.temperature", from, to)).map((q) => q.t);
            expect(got).toEqual(ts.filter((t) => t >= from && t <= to).sort((p, q) => p - q));
          },
        ),
        { numRuns: 30 },
      );
    });
  });
}

let dbCounter = 0;
contract("memory", () => new MemoryTelemetryStore());
contract(
  "dexie (fake-indexeddb)",
  () => new DexieTelemetryStore(`twin-test-${String(dbCounter++)}`),
);

describe("deterministic simulator", () => {
  const config = { simId: "sim-main", seed: 42, epochMs: 1_800_000_000_000, periodMs: 1000 };
  const run1: ScenarioRun = {
    id: "s1",
    scenario: "degradation",
    targetId: "dr-01",
    startTick: 50,
    durationTicks: 200,
    cancelledAtTick: null,
  };
  const runs = [run1];

  it("is bit-identical across instances and equal between tick and range sampling", () => {
    const a = new Simulator(config, demoModel(), runs);
    const b = new Simulator(config, demoModel(), runs);
    for (const tick of [0, 1, 77, 199, 3599, 3600])
      expect(a.sampleTick(tick)).toEqual(b.sampleTick(tick));
    const range = a.sampleRange("dr-01.vibration", 40, 120);
    const ticks = Array.from({ length: 81 }, (_, i) =>
      a.sampleTick(40 + i).find((x) => x.s === "dr-01.vibration"),
    );
    expect(range).toEqual(ticks);
  });

  it("different seeds give different noise; every reading is simulated and integer", () => {
    const a = new Simulator(config, demoModel(), []).sampleTick(10);
    const b = new Simulator({ ...config, seed: 43 }, demoModel(), []).sampleTick(10);
    expect(a).not.toEqual(b);
    expect(a.every((x) => x.simulated && Number.isSafeInteger(x.v) && x.q === "good")).toBe(true);
    expect(a.length).toBe(demoModel().streams.size);
  });

  it("a cancelled scenario stops at the cancellation tick", () => {
    const cancelled: ScenarioRun[] = [{ ...run1, cancelledAtTick: 100 }];
    const sim = new Simulator(config, demoModel(), cancelled);
    expect(sim.activeRuns(99)).toHaveLength(1);
    expect(sim.activeRuns(100)).toHaveLength(0);
  });
});
