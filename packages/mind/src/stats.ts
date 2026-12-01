/** Deterministic statistics over milli-unit telemetry series. Results are rounded to safe integers. */
import type { TelemetrySeries } from "./data";

export interface SeriesStats {
  n: number;
  min: number;
  max: number;
  mean: number;
  std: number;
  last: number;
  lastAt: number;
  /** Least-squares slope in milli-units per hour. */
  slopePerHour: number;
  /** z-score of the last value against the window, ×100 (integer). */
  lastZ100: number;
}

const HOUR = 3_600_000;

export function stats(s: TelemetrySeries): SeriesStats | null {
  const p = s.points;
  if (!p.length) return null;
  const n = p.length;
  let sum = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const x of p) {
    sum += x.v;
    if (x.v < min) min = x.v;
    if (x.v > max) max = x.v;
  }
  const mean = sum / n;
  let varSum = 0;
  for (const x of p) varSum += (x.v - mean) ** 2;
  const std = Math.sqrt(varSum / n);
  const t0 = p[0]?.t ?? 0;
  let st = 0;
  for (const x of p) st += (x.t - t0) / HOUR;
  const mt = st / n;
  let num = 0;
  let den = 0;
  for (const x of p) {
    const dt = (x.t - t0) / HOUR - mt;
    num += dt * (x.v - mean);
    den += dt * dt;
  }
  const last = p[n - 1] as { t: number; v: number };
  return {
    n,
    min,
    max,
    mean: Math.round(mean),
    std: Math.round(std),
    last: last.v,
    lastAt: last.t,
    slopePerHour: den > 0 ? Math.round(num / den) : 0,
    lastZ100: std > 0 ? Math.round(((last.v - mean) / std) * 100) : 0,
  };
}

/** Milli-units as a human-readable decimal string. */
export function fmt(milli: number, unit = ""): string {
  const v = (milli / 1000).toFixed(Math.abs(milli) >= 100_000 ? 1 : 2);
  return unit ? `${v} ${unit}` : v;
}

/** Projected ms until the series crosses `limit` at the current slope, or null if it is not heading there. */
export function timeToCross(
  st: SeriesStats,
  limit: number,
  direction: "above" | "below",
): number | null {
  if (direction === "above") {
    if (st.last >= limit) return 0;
    if (st.slopePerHour <= 0) return null;
    return Math.round(((limit - st.last) / st.slopePerHour) * HOUR);
  }
  if (st.last <= limit) return 0;
  if (st.slopePerHour >= 0) return null;
  return Math.round(((st.last - limit) / -st.slopePerHour) * HOUR);
}
