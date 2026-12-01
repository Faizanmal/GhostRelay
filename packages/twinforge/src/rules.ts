/**
 * Rules and anomaly detectors (R4.1–R4.4). Pure and deterministic: the same readings in the same order
 * produce the same transitions on every node. Floating-point use is limited to + − × ÷ (IEEE 754 exact
 * rounding, identical across engines); no transcendental functions.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { AlertSeverity, Detector } from "./events";
import type { Kind, Metric } from "./schema";
import type { Reading } from "./telemetry";

export const RULE_CATALOG_VERSION = 1;

export interface ThresholdRule {
  id: string;
  detector: "threshold";
  severity: "warn" | "crit";
  direction: "above" | "below";
  /** Raise when the window average crosses this (milli-units). */
  raise: number;
  /** Clear when the window average crosses back past this. Band = |raise − clear| > 0. */
  clear: number;
  windowMs: number;
  /** The condition must hold this long before a transition (debounce). */
  holdMs: number;
  label: string;
}

export interface EwmaRule {
  id: string;
  detector: "ewma";
  severity: "warn";
  /** Minimum absolute deviation (milli-units) to count as a spike. */
  minDeviation: number;
  warmup: number;
  holdMs: number;
  windowMs: number;
  label: string;
}

export interface CusumRule {
  id: string;
  detector: "cusum";
  severity: "warn";
  /** Allowance k and decision interval h (milli-units). */
  k: number;
  h: number;
  baseline: number;
  /**
   * Below this value the machine is considered stopped: drift detection is meaningless, so the baseline is
   * re-learned from scratch (an outage during learning would otherwise bias μ0 and cause false drift alerts).
   */
  floor: number;
  windowMs: number;
  label: string;
}

export type StreamRule = ThresholdRule | EwmaRule | CusumRule;

const SEC = 1000;
const t = (
  id: string,
  severity: "warn" | "crit",
  direction: "above" | "below",
  raise: number,
  clear: number,
  label: string,
  windowMs = 30 * SEC,
  holdMs = 10 * SEC,
): ThresholdRule => ({
  id,
  detector: "threshold",
  severity,
  direction,
  raise,
  clear,
  windowMs,
  holdMs,
  label,
});

/** Threshold rules per (kind, metric). Values in milli-units. */
const THRESHOLDS: Partial<Record<Kind, Partial<Record<Metric, ThresholdRule[]>>>> = {
  env_sensor: {
    temperature: [
      t("temp-env-warn", "warn", "above", 30_000, 28_500, "Zone temperature high"),
      t("temp-env-crit", "crit", "above", 35_000, 33_000, "Zone temperature critical"),
    ],
    humidity: [t("hum-env-warn", "warn", "above", 70_000, 65_000, "Humidity high")],
  },
  drive: {
    vibration: [
      // ISO 10816-3 style velocity bands (illustrative for simulated drives, not a certified limit).
      t("vib-drive-warn", "warn", "above", 7_100, 6_000, "Drive vibration high", 20 * SEC, 8 * SEC),
      t(
        "vib-drive-crit",
        "crit",
        "above",
        11_200,
        9_500,
        "Drive vibration critical",
        20 * SEC,
        8 * SEC,
      ),
    ],
    temperature: [
      t("temp-drive-warn", "warn", "above", 70_000, 65_000, "Drive temperature high"),
      t("temp-drive-crit", "crit", "above", 85_000, 80_000, "Drive temperature critical"),
    ],
    power: [
      t(
        "pwr-drive-loss",
        "crit",
        "below",
        300,
        1_000,
        "Drive not running (no power)",
        10 * SEC,
        5 * SEC,
      ),
    ],
  },
  conveyor: {
    belt_speed: [
      t("speed-conv-low", "warn", "below", 800, 1_200, "Belt stopped or slow", 10 * SEC, 5 * SEC),
    ],
  },
  sorter: {
    power: [
      t("pwr-sorter-loss", "crit", "below", 1_000, 3_000, "Sorter has no power", 10 * SEC, 5 * SEC),
    ],
  },
  palletizer: {
    power: [
      t(
        "pwr-pal-loss",
        "crit",
        "below",
        1_000,
        3_000,
        "Palletizer has no power",
        10 * SEC,
        5 * SEC,
      ),
    ],
  },
  compressor: {
    temperature: [
      t("temp-cmp-warn", "warn", "above", 90_000, 85_000, "Compressor temperature high"),
    ],
  },
  hvac: {
    power: [
      t("pwr-hvac-loss", "crit", "below", 500, 2_000, "HVAC unit not running", 10 * SEC, 5 * SEC),
    ],
    temperature: [t("temp-hvac-supply", "warn", "above", 18_000, 16_000, "Supply air too warm")],
  },
  switchgear: {
    power: [
      t(
        "pwr-swg-loss",
        "crit",
        "below",
        5_000,
        20_000,
        "Switchgear de-energized",
        10 * SEC,
        5 * SEC,
      ),
    ],
    temperature: [
      t("temp-swg-warn", "warn", "above", 50_000, 45_000, "Switchgear temperature high"),
    ],
  },
  transformer: {
    temperature: [
      t("temp-tx-warn", "warn", "above", 80_000, 75_000, "Transformer temperature high"),
      t("temp-tx-crit", "crit", "above", 95_000, 90_000, "Transformer temperature critical"),
    ],
  },
  mcc: {
    power: [
      t("pwr-mcc-loss", "crit", "below", 1_000, 5_000, "MCC de-energized", 10 * SEC, 5 * SEC),
    ],
    temperature: [t("temp-mcc-warn", "warn", "above", 45_000, 40_000, "MCC temperature high")],
  },
  distribution_board: {
    power: [
      t(
        "pwr-db-loss",
        "crit",
        "below",
        300,
        1_000,
        "Distribution board de-energized",
        10 * SEC,
        5 * SEC,
      ),
    ],
  },
  ups: {
    battery: [
      t("bat-ups-low", "warn", "below", 50_000, 60_000, "UPS battery low", 30 * SEC, 10 * SEC),
    ],
  },
  agv: {
    battery: [
      t("bat-agv-low", "warn", "below", 20_000, 25_000, "Vehicle battery low", 30 * SEC, 10 * SEC),
    ],
  },
  gateway: {
    signal: [t("sig-gw-low", "warn", "below", -85_000, -80_000, "Gateway radio signal weak")],
  },
  emergency_exit: {
    door_open: [
      t("door-exit-open", "warn", "above", 500, 200, "Emergency exit open", 5 * SEC, 5 * SEC),
    ],
  },
};

const EWMA: Partial<Record<Metric, number>> = {
  temperature: 4_000,
  vibration: 2_000,
  current: 15_000,
};

// k must exceed the normal swing (daily cycle + noise) above the learned baseline, or CUSUM drifts in
// normal operation; h sets detection delay. Checked by the 30-minute normal-operation test.
const CUSUM: Partial<
  Record<Kind, Partial<Record<Metric, { k: number; h: number; floor: number }>>>
> = {
  drive: {
    vibration: { k: 400, h: 25_000, floor: 600 },
    temperature: { k: 3_500, h: 120_000, floor: 0 },
  },
  transformer: { temperature: { k: 10_000, h: 150_000, floor: 0 } },
  compressor: { vibration: { k: 500, h: 25_000, floor: 600 } },
};

export function rulesFor(kind: Kind, metric: Metric): StreamRule[] {
  const out: StreamRule[] = [...(THRESHOLDS[kind]?.[metric] ?? [])];
  const minDeviation = EWMA[metric];
  if (minDeviation !== undefined && kind !== "env_sensor") {
    out.push({
      id: `ewma-${metric}`,
      detector: "ewma",
      severity: "warn",
      minDeviation,
      warmup: 30,
      holdMs: 10 * SEC,
      windowMs: 60 * SEC,
      label: `Sudden ${metric} change`,
    });
  }
  const c = CUSUM[kind]?.[metric];
  if (c) {
    out.push({
      id: `cusum-${metric}`,
      detector: "cusum",
      severity: "warn",
      k: c.k,
      h: c.h,
      floor: c.floor,
      baseline: 60,
      windowMs: 60 * SEC,
      label: `Gradual ${metric} drift (degradation)`,
    });
  }
  return out;
}

export function staleRuleId(metric: string): string {
  return `stale-${metric}`;
}

export function alertKey(ruleId: string, entityId: string, windowStart: number): string {
  return bytesToHex(sha256(utf8ToBytes(`${ruleId}|${entityId}|${String(windowStart)}`)));
}

export interface Transition {
  kind: "raise" | "clear";
  key: string;
  ruleId: string;
  entityId: string;
  streamId: string;
  metric: string;
  severity: AlertSeverity;
  detector: Detector;
  value: number | null;
  threshold: number | null;
  windowStart: number;
  t: number;
  detail: string;
}

// ------------------------------------------------------------------ per-stream evaluators

interface Ctx {
  entityId: string;
  streamId: string;
  metric: string;
}

export interface Evaluator {
  readonly ruleId: string;
  /** Feed a reading; returns a transition or null. */
  feed(r: Reading): Transition | null;
  /** Mark an alert that is open in the ledger as raised (resume after restart). */
  resume(key: string): void;
  readonly raisedKey: string | null;
}

const windowStartOf = (t: number, windowMs: number) => Math.floor(t / windowMs) * windowMs;

export class ThresholdEvaluator implements Evaluator {
  private readonly window: Reading[] = [];
  private sum = 0;
  private phase: "clear" | "pending" | "raised" | "clearing" = "clear";
  private since = 0;
  private key: string | null = null;

  constructor(
    readonly rule: ThresholdRule,
    private readonly ctx: Ctx,
  ) {}

  get ruleId(): string {
    return this.rule.id;
  }
  get raisedKey(): string | null {
    return this.key;
  }

  /** Window average, rounded toward zero to an integer (deterministic). */
  average(): number {
    return this.window.length ? Math.trunc(this.sum / this.window.length) : 0;
  }

  resume(key: string): void {
    this.key = key;
    this.phase = "raised";
  }

  feed(r: Reading): Transition | null {
    this.window.push(r);
    this.sum += r.v;
    while (this.window.length && (this.window[0]?.t ?? 0) <= r.t - this.rule.windowMs) {
      this.sum -= this.window.shift()?.v ?? 0;
    }
    const avg = this.average();
    const { raise, clear, direction, holdMs } = this.rule;
    const beyondRaise = direction === "above" ? avg >= raise : avg <= raise;
    const beyondClear = direction === "above" ? avg <= clear : avg >= clear;
    switch (this.phase) {
      case "clear":
        if (beyondRaise) {
          this.phase = "pending";
          this.since = r.t;
        }
        break;
      case "pending":
        if (!beyondRaise) this.phase = "clear";
        else if (r.t - this.since >= holdMs) {
          this.phase = "raised";
          const ws = windowStartOf(this.since, this.rule.windowMs);
          this.key = alertKey(this.rule.id, this.ctx.entityId, ws);
          return this.transition("raise", r, avg, raise, ws);
        }
        break;
      case "raised":
        if (beyondClear) {
          this.phase = "clearing";
          this.since = r.t;
        }
        break;
      case "clearing":
        if (!beyondClear) this.phase = "raised";
        else if (r.t - this.since >= holdMs) {
          this.phase = "clear";
          const tr = this.transition("clear", r, avg, clear, 0);
          this.key = null;
          return tr;
        }
        break;
    }
    return null;
  }

  private transition(
    kind: "raise" | "clear",
    r: Reading,
    avg: number,
    threshold: number,
    ws: number,
  ): Transition {
    return {
      kind,
      key: this.key ?? "",
      ruleId: this.rule.id,
      entityId: this.ctx.entityId,
      streamId: this.ctx.streamId,
      metric: this.ctx.metric,
      severity: this.rule.severity,
      detector: "threshold",
      value: avg,
      threshold,
      windowStart: ws,
      t: r.t,
      detail:
        kind === "raise"
          ? `${this.rule.label}: ${String(this.rule.windowMs / 1000)} s average ${this.rule.direction === "above" ? "≥" : "≤"} threshold`
          : `${this.rule.label}: back within limits`,
    };
  }
}

/** EWMA mean/variance (α = 1/8); spike when (x − μ)² ≥ 16σ² and |x − μ| ≥ minDeviation. */
export class EwmaEvaluator implements Evaluator {
  private n = 0;
  private mean = 0;
  private variance = 0;
  private phase: "clear" | "raised" | "clearing" = "clear";
  private since = 0;
  private key: string | null = null;

  constructor(
    readonly rule: EwmaRule,
    private readonly ctx: Ctx,
  ) {}

  get ruleId(): string {
    return this.rule.id;
  }
  get raisedKey(): string | null {
    return this.key;
  }
  resume(key: string): void {
    this.key = key;
    this.phase = "raised";
  }

  feed(r: Reading): Transition | null {
    const x = r.v;
    this.n++;
    if (this.n === 1) {
      this.mean = x;
      return null;
    }
    const diff = x - this.mean;
    const floor = (this.rule.minDeviation / 4) * (this.rule.minDeviation / 4);
    const variance = Math.max(this.variance, floor);
    const spike =
      this.n > this.rule.warmup &&
      diff * diff >= 16 * variance &&
      Math.abs(diff) >= this.rule.minDeviation;
    const calm = diff * diff < 4 * variance;
    // Update statistics after the decision (the spike is judged against the past).
    this.mean += diff / 8;
    this.variance += (diff * diff - this.variance) / 8;
    if (this.phase === "clear" && spike) {
      this.phase = "raised";
      const ws = windowStartOf(r.t, this.rule.windowMs);
      this.key = alertKey(this.rule.id, this.ctx.entityId, ws);
      return this.make(
        "raise",
        r,
        ws,
        `${this.rule.label}: ${String(Math.round(diff / 1000))} units from the recent mean`,
      );
    }
    if (this.phase === "raised" && calm) {
      this.phase = "clearing";
      this.since = r.t;
    } else if (this.phase === "clearing") {
      if (!calm) this.phase = "raised";
      else if (r.t - this.since >= this.rule.holdMs) {
        this.phase = "clear";
        const tr = this.make("clear", r, 0, `${this.rule.label}: settled`);
        this.key = null;
        return tr;
      }
    }
    return null;
  }

  private make(kind: "raise" | "clear", r: Reading, ws: number, detail: string): Transition {
    return {
      kind,
      key: this.key ?? "",
      ruleId: this.rule.id,
      entityId: this.ctx.entityId,
      streamId: this.ctx.streamId,
      metric: this.ctx.metric,
      severity: "warn",
      detector: "ewma",
      value: r.v,
      threshold: null,
      windowStart: ws,
      t: r.t,
      detail,
    };
  }
}

/** One-sided upper CUSUM in integers: S = max(0, S + x − μ0 − k), raise at S > h, clear at S = 0. */
export class CusumEvaluator implements Evaluator {
  private n = 0;
  private baseSum = 0;
  private mu0 = 0;
  private s = 0;
  private key: string | null = null;

  constructor(
    readonly rule: CusumRule,
    private readonly ctx: Ctx,
  ) {}

  get ruleId(): string {
    return this.rule.id;
  }
  get raisedKey(): string | null {
    return this.key;
  }
  resume(key: string): void {
    this.key = key;
    this.s = this.rule.h + 1;
  }

  /** Current cumulative sum (milli-unit·samples), for charts. */
  get statistic(): number {
    return this.s;
  }

  feed(r: Reading): Transition | null {
    if (r.v < this.rule.floor) {
      // Machine stopped: restart learning; an open drift alert closes (the stop has its own alerts).
      this.n = 0;
      this.baseSum = 0;
      this.s = 0;
      if (this.key) {
        const tr = this.make(
          "clear",
          r,
          0,
          `${this.rule.label}: machine stopped, re-learning baseline`,
        );
        this.key = null;
        return tr;
      }
      return null;
    }
    if (this.n < this.rule.baseline) {
      this.n++;
      this.baseSum += r.v;
      if (this.n === this.rule.baseline) this.mu0 = Math.trunc(this.baseSum / this.rule.baseline);
      return null;
    }
    this.s = Math.min(4 * this.rule.h, Math.max(0, this.s + r.v - this.mu0 - this.rule.k));
    if (!this.key && this.s > this.rule.h) {
      const ws = windowStartOf(r.t, this.rule.windowMs);
      this.key = alertKey(this.rule.id, this.ctx.entityId, ws);
      return this.make(
        "raise",
        r,
        ws,
        `${this.rule.label}: sustained rise above the learned baseline`,
      );
    }
    if (this.key && this.s === 0) {
      const tr = this.make("clear", r, 0, `${this.rule.label}: back at baseline`);
      this.key = null;
      return tr;
    }
    return null;
  }

  private make(kind: "raise" | "clear", r: Reading, ws: number, detail: string): Transition {
    return {
      kind,
      key: this.key ?? "",
      ruleId: this.rule.id,
      entityId: this.ctx.entityId,
      streamId: this.ctx.streamId,
      metric: this.ctx.metric,
      severity: "warn",
      detector: "cusum",
      value: r.v,
      threshold: this.mu0,
      windowStart: ws,
      t: r.t,
      detail,
    };
  }
}

export function evaluatorFor(rule: StreamRule, ctx: Ctx): Evaluator {
  switch (rule.detector) {
    case "threshold":
      return new ThresholdEvaluator(rule, ctx);
    case "ewma":
      return new EwmaEvaluator(rule, ctx);
    case "cusum":
      return new CusumEvaluator(rule, ctx);
  }
}
