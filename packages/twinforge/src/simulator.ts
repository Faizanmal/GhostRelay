/**
 * Deterministic synthetic telemetry (R3). SIMULATED: nothing here talks to real equipment.
 *
 * `sample(stream, tick)` is a pure function of (seed, stream id, tick, scenario schedule, model). Noise comes
 * from a counter-based generator, SHA-256(seed|stream|n) → uint32, so there is no generator state and any
 * tick can be regenerated on any node (history reconstruction after retention pruning). Waveforms are
 * piecewise linear (no Math.sin: transcendental functions are not bit-identical across engines).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import type { ScenarioName } from "./events";
import { dependencyGraph, impact } from "./graph";
import type { StreamInfo, TwinEntity, TwinModel } from "./model";
import type { Kind, Metric } from "./schema";
import type { Reading } from "./telemetry";

export interface SimConfig {
  simId: string;
  seed: number;
  epochMs: number;
  periodMs: number;
}

export interface ScenarioRun {
  id: string;
  scenario: ScenarioName;
  targetId: string;
  startTick: number;
  durationTicks: number;
  cancelledAtTick: number | null;
}

export const SCENARIO_INFO: Record<
  ScenarioName,
  { label: string; targets: readonly Kind[]; description: string; defaultTicks: number }
> = {
  normal: {
    label: "Normal operation",
    targets: [],
    description: "Baseline behavior with noise and daily cycles. No faults.",
    defaultTicks: 600,
  },
  overheat: {
    label: "Abnormal temperature",
    targets: ["hvac", "zone"],
    description:
      "The HVAC unit stops (or the zone loses cooling); zone temperatures climb about 17 °C, hold, then recover.",
    defaultTicks: 900,
  },
  degradation: {
    label: "Equipment degradation",
    targets: ["drive", "compressor"],
    description:
      "Bearing wear: vibration and temperature drift upward until the drive trips for the last 15 % of the run.",
    defaultTicks: 1200,
  },
  disconnection: {
    label: "Device disconnection",
    targets: ["gateway", "env_sensor", "vibration_sensor", "power_meter"],
    description:
      "The device stops reporting. Streams delivered through it go silent and become stale.",
    defaultTicks: 300,
  },
  recoverable_failure: {
    label: "Recoverable failure",
    targets: ["mcc", "distribution_board", "switchgear", "transformer"],
    description:
      "The breaker trips: the panel and everything it powers lose power, then supply is restored.",
    defaultTicks: 300,
  },
};

// ------------------------------------------------------------------ counter-based noise

function u32(seed: number, key: string, n: number): number {
  const h = sha256(utf8ToBytes(`${String(seed)}|${key}|${String(n)}`));
  return (((h[0] ?? 0) << 24) | ((h[1] ?? 0) << 16) | ((h[2] ?? 0) << 8) | (h[3] ?? 0)) >>> 0;
}

/** Uniform in [-1, 1). */
const unit = (seed: number, key: string, n: number): number => u32(seed, key, n) / 2147483648 - 1;

/** Smooth noise: linear interpolation between lattice points every `span` ticks, plus a small jitter. */
function smoothNoise(seed: number, key: string, tick: number, span = 16): number {
  const i = Math.floor(tick / span);
  const f = (tick - i * span) / span;
  const a = unit(seed, key, i);
  const b = unit(seed, key, i + 1);
  return a + (b - a) * f;
}

/** Triangle wave in [-1, 1] with the given period (ticks) and phase (0..1). */
function triangle(tick: number, period: number, phase: number): number {
  const p = (((tick / period + phase) % 1) + 1) % 1;
  return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
}

// ------------------------------------------------------------------ stream profiles

interface Profile {
  base: number;
  /** Daily-cycle amplitude (milli-units). */
  cycle: number;
  noise: number;
  min?: number;
  max?: number;
  pattern?: "door" | "pulse" | "sawtooth" | "charge";
}

const DAY_TICKS = 3600; // one simulated "day" is an hour of ticks, so cycles are visible in a demo.

function profile(kind: Kind, metric: Metric): Profile {
  const k = `${kind}.${metric}`;
  const table: Record<string, Profile> = {
    "env_sensor.temperature": { base: 22_000, cycle: 1_500, noise: 350 },
    "env_sensor.humidity": { base: 46_000, cycle: 4_000, noise: 1_200, min: 0, max: 100_000 },
    "drive.vibration": { base: 2_400, cycle: 0, noise: 350, min: 0 },
    "drive.temperature": { base: 48_000, cycle: 1_000, noise: 700 },
    "drive.current": { base: 12_500, cycle: 800, noise: 500, min: 0 },
    "drive.power": { base: 7_400, cycle: 400, noise: 250, min: 0 },
    "conveyor.belt_speed": { base: 1_500, cycle: 0, noise: 25, min: 0 },
    "conveyor.throughput": { base: 42_000, cycle: 8_000, noise: 3_500, min: 0 },
    "sorter.throughput": { base: 118_000, cycle: 20_000, noise: 7_000, min: 0 },
    "sorter.power": { base: 15_500, cycle: 1_000, noise: 500, min: 0 },
    "palletizer.power": { base: 9_000, cycle: 600, noise: 400, min: 0 },
    "palletizer.temperature": { base: 41_000, cycle: 800, noise: 600 },
    "palletizer.throughput": { base: 6_000, cycle: 1_000, noise: 600, min: 0 },
    "compressor.temperature": { base: 74_000, cycle: 2_000, noise: 1_200 },
    "compressor.power": { base: 22_000, cycle: 1_500, noise: 800, min: 0 },
    "compressor.vibration": { base: 3_400, cycle: 0, noise: 400, min: 0 },
    "hvac.power": { base: 18_000, cycle: 3_000, noise: 600, min: 0 },
    "hvac.temperature": { base: 13_500, cycle: 600, noise: 250 },
    "charger.power": { base: 0, cycle: 0, noise: 150, min: 0, pattern: "charge" },
    "agv.battery": { base: 0, cycle: 0, noise: 200, min: 0, max: 100_000, pattern: "sawtooth" },
    "utility_feed.power": { base: 165_000, cycle: 25_000, noise: 3_000, min: 0 },
    "switchgear.power": { base: 158_000, cycle: 24_000, noise: 2_800, min: 0 },
    "switchgear.current": { base: 228_000, cycle: 30_000, noise: 4_000, min: 0 },
    "switchgear.temperature": { base: 34_000, cycle: 1_500, noise: 500 },
    "transformer.temperature": { base: 56_000, cycle: 4_000, noise: 700 },
    "transformer.power": { base: 142_000, cycle: 22_000, noise: 2_500, min: 0 },
    "mcc.power": { base: 46_000, cycle: 6_000, noise: 1_200, min: 0 },
    "mcc.current": { base: 71_000, cycle: 8_000, noise: 1_800, min: 0 },
    "mcc.temperature": { base: 31_000, cycle: 1_200, noise: 400 },
    "ups.battery": { base: 100_000, cycle: 0, noise: 0, min: 0, max: 100_000 },
    "ups.power": { base: 3_100, cycle: 200, noise: 120, min: 0 },
    "distribution_board.power": { base: 12_000, cycle: 3_000, noise: 500, min: 0 },
    "gateway.signal": { base: -61_000, cycle: 0, noise: 3_000 },
    "wireless_ap.signal": { base: -47_000, cycle: 0, noise: 2_500 },
    "dock_door.door_open": { base: 0, cycle: 0, noise: 0, pattern: "door" },
    "personnel_gate.door_open": { base: 0, cycle: 0, noise: 0, pattern: "pulse" },
    "emergency_exit.door_open": { base: 0, cycle: 0, noise: 0 },
  };
  return table[k] ?? { base: 0, cycle: 0, noise: 100 };
}

// ------------------------------------------------------------------ scenario effects

interface Effects {
  /** Streams that produce no reading at this tick. */
  silent: Set<string>;
  /** Multiplicative factors and additive offsets per stream (milli-units). */
  scale: Map<string, number>;
  offset: Map<string, number>;
}

/** Fraction of a run elapsed at `tick`, or null when not active. */
function progress(run: ScenarioRun, tick: number): number | null {
  const end = Math.min(
    run.startTick + run.durationTicks,
    run.cancelledAtTick ?? Number.MAX_SAFE_INTEGER,
  );
  if (tick < run.startTick || tick >= end) return null;
  return (tick - run.startTick) / run.durationTicks;
}

function addOffset(fx: Effects, stream: string, v: number): void {
  fx.offset.set(stream, (fx.offset.get(stream) ?? 0) + v);
}
function mulScale(fx: Effects, stream: string, v: number): void {
  fx.scale.set(stream, (fx.scale.get(stream) ?? 1) * v);
}

export class Simulator {
  private readonly streamsByEntity = new Map<string, StreamInfo[]>();
  /** Streams silenced by a disconnection of each device (via chain and connected_to edges). */
  private readonly deliveredThrough = new Map<string, Set<string>>();
  /** Entities that stop when an entity fails (power and mechanical dependencies). */
  private readonly stoppedBy = new Map<string, string[]>();
  /** Entities starved of material (downstream over `feeds` only): throughput drops, power stays. */
  private readonly starvedBy = new Map<string, string[]>();
  private readonly zoneMembers = new Map<string, string[]>();
  readonly streams: readonly StreamInfo[];

  constructor(
    readonly config: SimConfig,
    readonly model: TwinModel,
    private runs: readonly ScenarioRun[],
  ) {
    this.streams = [...model.streams.values()].sort((a, b) => (a.streamId < b.streamId ? -1 : 1));
    for (const s of this.streams)
      this.streamsByEntity.set(s.entityId, [...(this.streamsByEntity.get(s.entityId) ?? []), s]);
    for (const e of model.entities.values()) {
      if (e.zoneId)
        this.zoneMembers.set(e.zoneId, [...(this.zoneMembers.get(e.zoneId) ?? []), e.id]);
    }
    // Delivery: a stream goes through its own entity and its `via` device; devices connected_to a gateway
    // deliver through that gateway too.
    const upstreamLinks = new Map<string, string[]>();
    for (const edge of model.edges)
      if (edge.rel === "connected_to")
        upstreamLinks.set(edge.src, [...(upstreamLinks.get(edge.src) ?? []), edge.dst]);
    for (const s of this.streams) {
      const chain = new Set<string>([s.entityId]);
      const queue = s.via ? [s.via, s.entityId] : [s.entityId];
      for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
        chain.add(n);
        for (const up of upstreamLinks.get(n) ?? []) if (!chain.has(up)) queue.push(up);
      }
      for (const d of chain) {
        const set = this.deliveredThrough.get(d) ?? new Set<string>();
        set.add(s.streamId);
        this.deliveredThrough.set(d, set);
      }
    }
    const full = dependencyGraph(model);
    const hard = dependencyGraph({
      entities: model.entities,
      edges: model.edges.filter((e) => e.rel !== "feeds"),
    });
    for (const id of full.nodes) {
      const stopped = [...impact(hard, [id]).impacted.keys()];
      const stoppedSet = new Set(stopped);
      this.stoppedBy.set(id, stopped);
      this.starvedBy.set(
        id,
        [...impact(full, [id, ...stopped]).impacted.keys()].filter((d) => !stoppedSet.has(d)),
      );
    }
  }

  setRuns(runs: readonly ScenarioRun[]): void {
    this.runs = runs;
  }

  timeOf(tick: number): number {
    return this.config.epochMs + tick * this.config.periodMs;
  }

  tickAt(t: number): number {
    return Math.max(0, Math.floor((t - this.config.epochMs) / this.config.periodMs));
  }

  activeRuns(tick: number): { run: ScenarioRun; progress: number }[] {
    const out: { run: ScenarioRun; progress: number }[] = [];
    for (const run of this.runs) {
      const p = progress(run, tick);
      if (p !== null) out.push({ run, progress: p });
    }
    return out;
  }

  private effects(tick: number): Effects {
    const fx: Effects = { silent: new Set(), scale: new Map(), offset: new Map() };
    for (const { run, progress: p } of this.activeRuns(tick)) {
      const target = this.model.entities.get(run.targetId);
      if (!target) continue;
      switch (run.scenario) {
        case "normal":
          break;
        case "overheat": {
          const zone = target.kind === "zone" ? target.id : target.zoneId;
          if (target.kind === "hvac") {
            for (const s of this.streamsByEntity.get(target.id) ?? [])
              if (s.metric === "power") mulScale(fx, s.streamId, 0.02);
              else if (s.metric === "temperature") addOffset(fx, s.streamId, 9_000 * ramp(p));
          }
          for (const member of zone ? (this.zoneMembers.get(zone) ?? []) : []) {
            const kind = this.model.entities.get(member)?.kind;
            for (const s of this.streamsByEntity.get(member) ?? []) {
              if (s.metric !== "temperature" || kind === "hvac") continue;
              addOffset(fx, s.streamId, (kind === "env_sensor" ? 17_000 : 9_000) * ramp(p));
            }
          }
          break;
        }
        case "degradation": {
          const tripped = p >= 0.85;
          const wear = Math.min(1, p / 0.85);
          for (const s of this.streamsByEntity.get(target.id) ?? []) {
            if (tripped) {
              if (s.metric === "temperature")
                addOffset(fx, s.streamId, 18_000 * (1 - (p - 0.85) / 0.15));
              else mulScale(fx, s.streamId, 0.02);
            } else if (s.metric === "vibration") addOffset(fx, s.streamId, 10_500 * wear * wear);
            else if (s.metric === "temperature") addOffset(fx, s.streamId, 34_000 * wear);
            else if (s.metric === "current") addOffset(fx, s.streamId, 4_000 * wear);
          }
          if (tripped) this.stopDependents(fx, target.id);
          break;
        }
        case "disconnection":
          for (const sid of this.deliveredThrough.get(target.id) ?? []) fx.silent.add(sid);
          break;
        case "recoverable_failure": {
          for (const s of this.streamsByEntity.get(target.id) ?? [])
            if (s.metric !== "temperature") mulScale(fx, s.streamId, 0);
            else addOffset(fx, s.streamId, -4_000 * Math.min(1, p * 4));
          this.stopDependents(fx, target.id);
          break;
        }
      }
    }
    return fx;
  }

  /**
   * Dependents of a failed entity: powered/mechanical dependents stop (power, current, speed, throughput and
   * vibration near zero, drives cool down); material-flow dependents are starved (throughput only).
   */
  private stopDependents(fx: Effects, id: string): void {
    for (const d of this.stoppedBy.get(id) ?? []) {
      for (const s of this.streamsByEntity.get(d) ?? []) {
        if (["power", "current", "belt_speed", "throughput", "vibration"].includes(s.metric))
          mulScale(fx, s.streamId, 0.02);
        else if (s.metric === "temperature" && this.model.entities.get(d)?.kind === "drive")
          addOffset(fx, s.streamId, -6_000);
      }
    }
    for (const d of this.starvedBy.get(id) ?? [])
      for (const s of this.streamsByEntity.get(d) ?? [])
        if (s.metric === "throughput") mulScale(fx, s.streamId, 0.02);
  }

  private baseValue(entity: TwinEntity, s: StreamInfo, tick: number): number {
    const prof = profile(entity.kind, s.metric);
    const seed = this.config.seed;
    // Stable per-stream offset (±4 % of base) so identical equipment does not read identically.
    const individual = Math.round(
      unit(seed, `${s.streamId}#offset`, 0) * Math.abs(prof.base) * 0.04,
    );
    const phase = (u32(seed, `${s.streamId}#phase`, 0) % 1000) / 1000;
    let v = prof.base + individual;
    switch (prof.pattern) {
      case "door": {
        // Dock doors open for 90 ticks out of every 420, at a per-door phase.
        const cycle = (tick + Math.floor(phase * 420)) % 420;
        return cycle < 90 ? 1000 : 0;
      }
      case "pulse": {
        const cycle = (tick + Math.floor(phase * 97)) % 97;
        return cycle < 4 ? 1000 : 0;
      }
      case "sawtooth": {
        // Battery drains from 100 % to 25 % over 1800 ticks, then charges back over 300.
        const c = (tick + Math.floor(phase * 2100)) % 2100;
        v =
          c < 1800
            ? 100_000 - Math.round((75_000 * c) / 1800)
            : 25_000 + Math.round((75_000 * (c - 1800)) / 300);
        break;
      }
      case "charge": {
        const c = (tick + Math.floor(phase * 1500)) % 1500;
        v = c < 600 ? 5_800 : 0;
        break;
      }
      default:
        v += Math.round(prof.cycle * triangle(tick, DAY_TICKS, phase));
    }
    v += Math.round(prof.noise * smoothNoise(seed, s.streamId, tick));
    v += Math.round(prof.noise * 0.25 * unit(seed, `${s.streamId}#j`, tick));
    return v;
  }

  /** One reading per stream for `tick`, sorted by stream id. Silent streams are omitted. */
  sampleTick(tick: number): Reading[] {
    const fx = this.effects(tick);
    const t = this.timeOf(tick);
    const out: Reading[] = [];
    for (const s of this.streams) {
      if (fx.silent.has(s.streamId)) continue;
      const r = this.sampleWith(s, tick, t, fx);
      if (r) out.push(r);
    }
    return out;
  }

  /** Readings of one stream for ticks [from, to] (history regeneration). */
  sampleRange(streamId: string, fromTick: number, toTick: number): Reading[] {
    const s = this.model.streams.get(streamId);
    if (!s) return [];
    const out: Reading[] = [];
    for (let n = Math.max(0, fromTick); n <= toTick; n++) {
      const fx = this.effects(n);
      if (fx.silent.has(streamId)) continue;
      const r = this.sampleWith(s, n, this.timeOf(n), fx);
      if (r) out.push(r);
    }
    return out;
  }

  private sampleWith(s: StreamInfo, tick: number, t: number, fx: Effects): Reading | null {
    const entity = this.model.entities.get(s.entityId);
    if (!entity) return null;
    const prof = profile(entity.kind, s.metric);
    let v = this.baseValue(entity, s, tick);
    v = Math.round(v * (fx.scale.get(s.streamId) ?? 1) + (fx.offset.get(s.streamId) ?? 0));
    if (prof.min !== undefined) v = Math.max(prof.min, v);
    if (prof.max !== undefined) v = Math.min(prof.max, v);
    return { s: s.streamId, t, v, q: "good", simulated: true };
  }
}

/** 0 → 1 over the first quarter, hold, 1 → 0 over the last quarter. */
function ramp(p: number): number {
  if (p < 0.25) return p / 0.25;
  if (p > 0.75) return Math.max(0, (1 - p) / 0.25);
  return 1;
}

export function runsFromRows(rows: readonly { [k: string]: unknown; id: string }[]): ScenarioRun[] {
  return rows
    .map((r) => ({
      id: r.id,
      scenario: r["scenario"] as ScenarioName,
      targetId: String(r["targetId"]),
      startTick: Number(r["startTick"]),
      durationTicks: Number(r["durationTicks"]),
      cancelledAtTick: typeof r["cancelledAtTick"] === "number" ? r["cancelledAtTick"] : null,
    }))
    .sort((a, b) => a.startTick - b.startTick || (a.id < b.id ? -1 : 1));
}
