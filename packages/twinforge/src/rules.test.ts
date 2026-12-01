/** Rule engine properties (R4.1, R4.2, AC-TW-4): determinism, hysteresis, hold time, no flapping. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CusumEvaluator,
  EwmaEvaluator,
  ThresholdEvaluator,
  alertKey,
  rulesFor,
  type ThresholdRule,
  type Transition,
} from "./rules";
import type { Reading } from "./telemetry";

const ctx = { entityId: "e-1", streamId: "e-1.temperature", metric: "temperature" };
const rule: ThresholdRule = {
  id: "t-warn",
  detector: "threshold",
  severity: "warn",
  direction: "above",
  raise: 30_000,
  clear: 28_000,
  windowMs: 5_000,
  holdMs: 3_000,
  label: "test",
};

const series = (values: readonly number[], period = 1000): Reading[] =>
  values.map((v, i) => ({ s: ctx.streamId, t: i * period, v, q: "good", simulated: true }));

function run(
  values: readonly number[],
  r: ThresholdRule = rule,
): { tr: Transition[]; avgAt: Map<number, number> } {
  const ev = new ThresholdEvaluator(r, ctx);
  const tr: Transition[] = [];
  const avgAt = new Map<number, number>();
  for (const reading of series(values)) {
    const t = ev.feed(reading);
    avgAt.set(reading.t, ev.average());
    if (t) tr.push(t);
  }
  return { tr, avgAt };
}

describe("threshold rule with hysteresis", () => {
  it("never transitions while the signal stays inside the band (no flapping)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: rule.clear + 1, max: rule.raise - 1 }), { maxLength: 400 }),
        (values) => {
          expect(run(values).tr).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("transitions alternate raise/clear, respect the hold time and are justified by the window average", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 20_000, max: 40_000 }), { minLength: 1, maxLength: 500 }),
        (values) => {
          const { tr, avgAt } = run(values);
          tr.forEach((t, i) => {
            expect(t.kind).toBe(i % 2 === 0 ? "raise" : "clear");
            const avg = avgAt.get(t.t) ?? NaN;
            if (t.kind === "raise") expect(avg).toBeGreaterThanOrEqual(rule.raise);
            else expect(avg).toBeLessThanOrEqual(rule.clear);
            if (i > 0) expect(t.t - (tr[i - 1]?.t ?? 0)).toBeGreaterThanOrEqual(rule.holdMs);
            if (t.kind === "clear") expect(t.key).toBe(tr[i - 1]?.key);
          });
        },
      ),
      { numRuns: 200 },
    );
  });

  it("an oscillating boundary signal produces at most one raise per sustained excursion", () => {
    // Square wave around the raise level with a period shorter than the hold time.
    const values = Array.from({ length: 600 }, (_, i) => (i % 4 < 2 ? 31_000 : 29_000));
    const { tr } = run(values);
    expect(tr.filter((t) => t.kind === "raise").length).toBeLessThanOrEqual(1);
    expect(tr.filter((t) => t.kind === "clear")).toEqual([]);
  });

  it("is deterministic and produces the same alert keys for the same input", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 60_000 }), { maxLength: 300 }), (values) => {
        expect(run(values).tr).toEqual(run(values).tr);
      }),
      { numRuns: 100 },
    );
    expect(alertKey("r", "e", 1000)).toBe(alertKey("r", "e", 1000));
    expect(alertKey("r", "e", 1000)).not.toBe(alertKey("r", "e", 2000));
    expect(alertKey("r", "e", 1000)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("supports below-direction rules (loss of power)", () => {
    const below: ThresholdRule = {
      ...rule,
      id: "pwr",
      direction: "below",
      raise: 500,
      clear: 2000,
    };
    const values = [
      ...Array(20).fill(5000),
      ...Array(20).fill(0),
      ...Array(20).fill(5000),
    ] as number[];
    const { tr } = run(values, below);
    expect(tr.map((t) => t.kind)).toEqual(["raise", "clear"]);
  });
});

describe("anomaly detectors", () => {
  it("EWMA flags a spike after warm-up and settles; quiet noise does not trigger it", () => {
    const r = rulesFor("drive", "vibration").find((x) => x.detector === "ewma");
    if (r?.detector !== "ewma") throw new Error("missing ewma rule");
    const quiet = Array.from({ length: 300 }, (_, i) => 2400 + ((i * 37) % 300) - 150);
    const ev = new EwmaEvaluator(r, ctx);
    const quietTr = series(quiet)
      .map((x) => ev.feed(x))
      .filter(Boolean);
    expect(quietTr).toEqual([]);
    const ev2 = new EwmaEvaluator(r, ctx);
    const spiky = [...quiet.slice(0, 100), 9000, 9000, ...quiet.slice(0, 100)];
    const tr = series(spiky)
      .map((x) => ev2.feed(x))
      .filter((x): x is Transition => x !== null);
    expect(tr.map((t) => t.kind)).toEqual(["raise", "clear"]);
    expect(tr[0]?.t).toBe(100_000);
  });

  it("CUSUM detects a slow drift that never crosses a fixed threshold", () => {
    const r = rulesFor("drive", "vibration").find((x) => x.detector === "cusum");
    if (r?.detector !== "cusum") throw new Error("missing cusum rule");
    const ev = new CusumEvaluator(r, ctx);
    // Baseline 2400 for 100 samples, then +6 per sample: after 300 samples +1800 (still below 7100 warn).
    const values = Array.from({ length: 400 }, (_, i) => 2400 + (i < 100 ? 0 : (i - 100) * 6));
    const tr = series(values)
      .map((x) => ev.feed(x))
      .filter((x): x is Transition => x !== null);
    expect(tr[0]?.kind).toBe("raise");
    expect(Math.max(...values)).toBeLessThan(7100);
  });

  it("CUSUM does not learn a stopped machine as its baseline (regression: outage during learning)", () => {
    const r = rulesFor("drive", "vibration").find((x) => x.detector === "cusum");
    if (r?.detector !== "cusum") throw new Error("missing cusum rule");
    const ev = new CusumEvaluator(r, ctx);
    // 30 samples running, 150 stopped (~50), then running again for 600 samples at the normal level.
    const values = [
      ...Array(30).fill(2400),
      ...Array(150).fill(50),
      ...Array(600).fill(2400),
    ] as number[];
    const tr = series(values)
      .map((x) => ev.feed(x))
      .filter((x): x is Transition => x !== null);
    expect(tr).toEqual([]);
  });

  it("CUSUM is deterministic in integer arithmetic", () => {
    const r = rulesFor("drive", "vibration").find((x) => x.detector === "cusum");
    if (r?.detector !== "cusum") throw new Error("missing cusum rule");
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 20_000 }), { minLength: 61, maxLength: 300 }),
        (values) => {
          const a = new CusumEvaluator(r, ctx);
          const b = new CusumEvaluator(r, ctx);
          const ta = series(values).map((x) => a.feed(x));
          const tb = series(values).map((x) => b.feed(x));
          expect(ta).toEqual(tb);
          expect(Number.isSafeInteger(a.statistic)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
