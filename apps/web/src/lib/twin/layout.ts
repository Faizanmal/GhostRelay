/**
 * Pure helpers shared by the 3D scene and the 2D plan: heatmap interpolation, footprints, camera presets.
 * Units: twin positions are millimetres; the scene uses metres.
 */
import type { TwinEntity } from "@ghostrelay/twinforge";

export interface ModelInfo {
  key: string;
  triangles: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

export interface Manifest {
  file: string;
  bytes: number;
  sha256: string;
  triangles: number;
  license: string;
  models: ModelInfo[];
}

export const SITE = { x0: -42_000, x1: 44_000, z0: -27_000, z1: 27_000 } as const;
export const BUILDING_M = { width: 80, depth: 50 } as const;

export const toMeters = (mm: number): number => mm / 1000;

/** Footprint rectangle (mm) of an entity in plan view, honoring rotation in 90° steps (others: bounding box). */
export function footprint(
  e: Pick<TwinEntity, "position" | "rotationDeg" | "props" | "kind" | "model">,
  models: ReadonlyMap<string, ModelInfo>,
): { x: number; z: number; w: number; d: number } {
  if (e.kind === "zone") {
    const w = typeof e.props["width"] === "number" ? e.props["width"] : 10_000;
    const d = typeof e.props["depth"] === "number" ? e.props["depth"] : 10_000;
    return { x: e.position.x - w / 2, z: e.position.z - d / 2, w, d };
  }
  const b = models.get(e.model)?.bounds ?? { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
  const sx = (b.max[0] - b.min[0]) * 1000;
  const sz = (b.max[2] - b.min[2]) * 1000;
  const rot = ((e.rotationDeg % 180) + 180) % 180;
  const swap = rot > 45 && rot < 135;
  const w = Math.max(300, swap ? sz : sx);
  const d = Math.max(300, swap ? sx : sz);
  return { x: e.position.x - w / 2, z: e.position.z - d / 2, w, d };
}

/** Height of the model top in metres (for beacons and labels). */
export function topOf(
  e: Pick<TwinEntity, "position" | "model">,
  models: ReadonlyMap<string, ModelInfo>,
): number {
  return toMeters(e.position.y) + (models.get(e.model)?.bounds.max[1] ?? 1);
}

export interface HeatPoint {
  x: number;
  z: number;
  /** milli-units */
  v: number;
}

export const HEAT_METRICS = {
  temperature: { label: "Temperature", unit: "°C", min: 15_000, max: 40_000 },
  humidity: { label: "Humidity", unit: "%RH", min: 20_000, max: 80_000 },
} as const;
export type HeatMetric = keyof typeof HEAT_METRICS;

/**
 * Inverse-distance-weighted grid (power 2) over the building. Returns null without points. Cells closer than
 * 1 m to a sensor take its value. Values in milli-units.
 */
export function idwGrid(
  points: readonly HeatPoint[],
  w: number,
  h: number,
  bounds = { x0: -40_000, x1: 40_000, z0: -25_000, z1: 25_000 },
): Float64Array | null {
  if (!points.length) return null;
  const out = new Float64Array(w * h);
  for (let j = 0; j < h; j++) {
    const z = bounds.z0 + ((j + 0.5) / h) * (bounds.z1 - bounds.z0);
    for (let i = 0; i < w; i++) {
      const x = bounds.x0 + ((i + 0.5) / w) * (bounds.x1 - bounds.x0);
      let num = 0;
      let den = 0;
      let exact: number | null = null;
      for (const p of points) {
        const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d2 < 1_000_000) {
          exact = p.v;
          break;
        }
        const wgt = 1 / d2;
        num += wgt * p.v;
        den += wgt;
      }
      out[j * w + i] = exact ?? num / den;
    }
  }
  return out;
}

/** Blue → green → yellow → red ramp for t in [0, 1]. */
export function ramp(t: number): [number, number, number] {
  const c = Math.min(1, Math.max(0, t));
  const stops: [number, [number, number, number]][] = [
    [0, [37, 99, 235]],
    [0.35, [16, 185, 129]],
    [0.65, [250, 204, 21]],
    [1, [239, 68, 68]],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i] as [number, [number, number, number]];
    const [t0, c0] = stops[i - 1] as [number, [number, number, number]];
    if (c <= t1) {
      const f = (c - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return [239, 68, 68];
}

export function heatRGBA(grid: Float64Array, metric: HeatMetric, alpha = 150): Uint8Array {
  const { min, max } = HEAT_METRICS[metric];
  const out = new Uint8Array(grid.length * 4);
  grid.forEach((v, k) => {
    const [r, g, b] = ramp((v - min) / (max - min));
    out.set([r, g, b, alpha], k * 4);
  });
  return out;
}

export interface CameraPreset {
  id: string;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: readonly CameraPreset[] = [
  { id: "overview", label: "Overview", position: [0, 62, 58], target: [0, 0, 0] },
  { id: "storage", label: "Storage", position: [-4, 20, 14], target: [-4, 2, -13] },
  { id: "line", label: "Conveyor line", position: [-8, 14, 32], target: [-6, 1, 13] },
  { id: "electrical", label: "Electrical room", position: [24, 12, 10], target: [29, 1, -6] },
  { id: "maintenance", label: "Maintenance bay", position: [22, 12, -2], target: [28, 1, -19] },
];
