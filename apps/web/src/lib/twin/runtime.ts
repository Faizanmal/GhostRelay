"use client";

/**
 * Browser twin runtime (ADR 0024): the TwinForge engine on the field node's ledger, a local IndexedDB
 * telemetry store, the deterministic simulator (default, works offline) or an MQTT subscription, and the
 * keyed outbox that turns approved triggers into FieldOps work orders.
 *
 * Everything here is SIMULATED telemetry: no physical equipment is connected.
 */
import { execute as executeFieldOps } from "@ghostrelay/fieldops";
import {
  DEMO_PHYSICAL_ASSETS,
  KINDS,
  Simulator,
  TwinEngine,
  buildModel,
  demoCommands,
  deriveStates,
  executeTwin,
  kindDef,
  openAlertsFrom,
  reconstructAt,
  runsFromRows,
  timeline,
  type EntityStatus,
  type OpenAlert,
  type Reading,
  type RowSource,
  type ScenarioRun,
  type SimConfig,
  type Timeline,
  type TwinCommand,
  type TwinContext,
  type TwinModel,
} from "@ghostrelay/twinforge";
import { DexieTelemetryStore } from "@ghostrelay/twinforge/dexie";
import type { MqttTelemetrySource, SourceStatus } from "@ghostrelay/twinforge/mqtt";
import type { Row } from "@ghostrelay/kernel/core";
import type { Runtime } from "@/lib/field/runtime";

export const SPEEDS = [1, 5, 20, 60] as const;
/** Raw readings kept locally (twin clock). Older readings are regenerated from the simulator config. */
export const RETENTION_MS = 30 * 60_000;
const LOOP_MS = 200;
const MAX_TICKS_PER_LOOP = 60;
const MAX_BATCH_READINGS = 1900;

export interface TwinView {
  model: TwinModel;
  states: Map<string, EntityStatus>;
  openAlerts: OpenAlert[];
  alerts: Row[];
  triggers: Row[];
  scenarios: ScenarioRun[];
  tRef: number;
  latest: ReadonlyMap<string, Reading>;
  historical: { at: number; events: number } | null;
}

export type SourceMode = "local" | "mqtt";

export class TwinRuntime {
  readonly store: DexieTelemetryStore;
  readonly engine: TwinEngine;
  readonly latest = new Map<string, Reading>();
  tick = 0;
  speed: (typeof SPEEDS)[number] = 5;
  running = true;
  mode: SourceMode = "local";
  mqtt: { source: MqttTelemetrySource; url: string; status: SourceStatus } | null = null;
  lastError: string | null = null;
  private sim: Simulator | null = null;
  private simSignature = "";
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private lastLoop = 0;
  private carry = 0;
  private listeners = new Set<() => void>();
  private lastPrune = 0;
  private outboxRunning = false;
  /** Frames rendered and loop timings, exposed for the performance probe. */
  readonly perf = { loops: 0, ticks: 0, lastLoopMs: 0, maxLoopMs: 0 };

  private constructor(readonly field: Runtime) {
    this.store = new DexieTelemetryStore(`gr-twin-telemetry-${field.meta.ws}`);
    this.engine = new TwinEngine(field.kernel, this.store, () => this.model());
  }

  static async open(field: Runtime): Promise<TwinRuntime> {
    const rt = new TwinRuntime(field);
    const saved = Number(localStorage.getItem(rt.tickKey()) ?? "0");
    rt.tick = Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
    rt.refreshSim();
    if (rt.sim) {
      await rt.loadLatest();
      await rt.engine.warm(rt.now());
      await rt.executeOutbox();
    }
    field.kernel.subscribe(() => {
      rt.refreshSim();
      rt.emit();
    });
    rt.timer = setInterval(() => void rt.loop(), LOOP_MS);
    return rt;
  }

  private tickKey(): string {
    return `ghostrelay-twin-tick:${this.field.meta.ws}`;
  }

  get kernel() {
    return this.field.kernel;
  }

  model(): TwinModel {
    return buildModel(this.kernel);
  }

  config(): SimConfig | null {
    const row = this.kernel.get("tw_sim", "sim-main");
    if (!row) return null;
    return {
      simId: "sim-main",
      seed: Number(row["seed"]),
      epochMs: Number(row["epochMs"]),
      periodMs: Number(row["periodMs"]),
    };
  }

  simulator(): Simulator | null {
    return this.sim;
  }

  /** Twin clock (T_ref): simulator time of the current tick. */
  now(): number {
    return this.sim ? this.sim.timeOf(this.tick) : 0;
  }

  /** Rebuild the simulator when the definition, edges or scenario schedule change. */
  private refreshSim(): void {
    const cfg = this.config();
    if (!cfg) {
      this.sim = null;
      return;
    }
    const sig = [
      JSON.stringify(cfg),
      ...this.kernel.rows("tw_entities").map((r) => String(r["lastEvent"])),
      ...this.kernel.rows("tw_edges").map((r) => `${r.id}:${String(r["removed"])}`),
      ...this.kernel.rows("tw_scenarios").map((r) => `${r.id}:${String(r["cancelledAtTick"])}`),
    ].join("|");
    if (sig === this.simSignature) return;
    this.simSignature = sig;
    const runs = runsFromRows(this.kernel.rows("tw_scenarios"));
    this.sim = new Simulator(cfg, this.model(), runs);
    if (this.mqtt) void this.mqtt.source.publishControl(runs).catch(() => undefined);
  }

  private async loadLatest(): Promise<void> {
    for (const s of this.model().streams.keys()) {
      const r = await this.store.latest(s);
      if (r) {
        this.latest.set(s, r);
        if (this.sim) this.tick = Math.max(this.tick, this.sim.tickAt(r.t) + 1);
      }
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  // ------------------------------------------------------------------ simulation loop

  private async loop(): Promise<void> {
    const nowMs = performance.now();
    const elapsed = this.lastLoop ? nowMs - this.lastLoop : LOOP_MS;
    this.lastLoop = nowMs;
    if (this.busy || !this.running || this.mode !== "local" || !this.sim) return;
    this.carry += (elapsed * this.speed) / this.sim.config.periodMs;
    const due = Math.min(MAX_TICKS_PER_LOOP, Math.floor(this.carry));
    if (due <= 0) return;
    this.carry -= due;
    if (this.carry > MAX_TICKS_PER_LOOP) this.carry = 0; // fell behind: drop, do not spiral
    this.busy = true;
    const started = performance.now();
    try {
      await this.advance(due);
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    } finally {
      this.busy = false;
      const took = performance.now() - started;
      this.perf.loops++;
      this.perf.lastLoopMs = took;
      this.perf.maxLoopMs = Math.max(this.perf.maxLoopMs, took);
      this.emit();
    }
  }

  /** Generate and ingest `n` ticks (also used by tests and the "step" button). */
  async advance(n: number): Promise<void> {
    const sim = this.sim;
    if (!sim) return;
    let batch: Reading[] = [];
    const flush = async (t: number) => {
      if (batch.length) await this.ingest(batch, t);
      batch = [];
      await this.engine.tick(t);
    };
    for (let i = 0; i < n; i++) {
      const readings = sim.sampleTick(this.tick);
      if (batch.length + readings.length > MAX_BATCH_READINGS)
        await flush(sim.timeOf(this.tick - 1));
      batch.push(...readings);
      this.tick++;
      this.perf.ticks++;
    }
    await flush(sim.timeOf(this.tick - 1));
    localStorage.setItem(this.tickKey(), String(this.tick));
    const t = this.now();
    if (t - this.lastPrune > 5 * 60_000) {
      this.lastPrune = t;
      await this.store.prune(t - RETENTION_MS);
    }
  }

  private async ingest(readings: readonly Reading[], tRef: number): Promise<void> {
    await this.engine.ingest(readings, tRef);
    for (const r of readings) {
      const prev = this.latest.get(r.s);
      if (!prev || prev.t <= r.t) this.latest.set(r.s, r);
    }
  }

  setSpeed(speed: (typeof SPEEDS)[number]): void {
    this.speed = speed;
    this.emit();
  }

  setRunning(running: boolean): void {
    this.running = running;
    this.emit();
  }

  // ------------------------------------------------------------------ MQTT source

  async connectMqtt(url: string): Promise<void> {
    await this.disconnectMqtt();
    const { connectMqtt, MqttTelemetrySource } = await import("@ghostrelay/twinforge/mqtt");
    const cfg = this.config();
    if (!cfg) throw new Error("configure the simulator first");
    const client = connectMqtt(url);
    const source = new MqttTelemetrySource(
      client,
      cfg.simId,
      (batch) => {
        void (async () => {
          const sim = this.sim;
          const tRef = Math.max(...batch.map((r) => r.t));
          await this.ingest(batch, tRef);
          if (sim) this.tick = Math.max(this.tick, sim.tickAt(tRef));
          await this.engine.tick(tRef);
          localStorage.setItem(this.tickKey(), String(this.tick));
          this.emit();
        })().catch((e: unknown) => {
          this.lastError = e instanceof Error ? e.message : String(e);
        });
      },
      {
        onStatus: (s) => {
          if (this.mqtt) this.mqtt.status = { ...s };
          this.emit();
        },
      },
    );
    this.mqtt = { source, url, status: { ...source.status } };
    this.mode = "mqtt";
    await source.start();
    await source.publishControl(runsFromRows(this.kernel.rows("tw_scenarios")));
    this.emit();
  }

  async disconnectMqtt(): Promise<void> {
    const m = this.mqtt;
    this.mqtt = null;
    this.mode = "local";
    if (m) await m.source.stop().catch(() => undefined);
    this.emit();
  }

  /** The publisher's config must match the ledger's, or readings and history disagree. */
  mqttConfigMismatch(): string | null {
    const c = this.mqtt?.status.config;
    const own = this.config();
    if (!c || !own) return null;
    if (c.seed !== own.seed || c.epochMs !== own.epochMs || c.periodMs !== own.periodMs)
      return `publisher uses seed ${String(c.seed)}, epoch ${String(c.epochMs)}; this twin uses seed ${String(own.seed)}, epoch ${String(own.epochMs)}`;
    return null;
  }

  // ------------------------------------------------------------------ commands, seed, outbox

  ctx(): TwinContext {
    return { ledger: this.kernel, now: () => this.now() };
  }

  async run(command: TwinCommand): Promise<string> {
    const r = await executeTwin(this.ctx(), command);
    this.refreshSim();
    this.emit();
    return r.id;
  }

  /** Build the demo warehouse: FieldOps asset records for key equipment, then the twin definition. */
  async seedDemo(progress: (done: number, total: number) => void): Promise<void> {
    // The simulator configuration is written last, so a configured twin is a complete one. An interrupted seed
    // (reload, navigation, crash) leaves the workspace unconfigured and the next run resumes where it stopped.
    if (this.config()) throw new Error("this workspace already has a twin");
    const site = this.kernel.rows("rm_sites")[0];
    if (!site) throw new Error("the workspace has no site");
    const epoch = Math.floor(Date.now() / 1000) * 1000;
    const all = demoCommands(epoch);
    const existingEdges = new Set(this.model().edges.map((e) => `${e.src}|${e.rel}|${e.dst}`));
    const commands = [
      ...all.filter((c) => {
        if (c.op === "sim.configure") return false;
        if (c.op === "entity.define") return !this.kernel.get("tw_entities", c.entityId ?? "");
        if (c.op === "relationship.define") return !existingEdges.has(`${c.src}|${c.rel}|${c.dst}`);
        return true;
      }),
      ...all.filter((c) => c.op === "sim.configure"),
    ];
    const linked = new Set<string>(DEMO_PHYSICAL_ASSETS);
    const total = linked.size + commands.length;
    let done = 0;
    for (const c of commands) {
      if (c.op !== "entity.define" || !c.entityId || !linked.has(c.entityId)) continue;
      const assetId = `asset-${c.entityId}`;
      if (!this.kernel.get("rm_assets", assetId))
        await executeFieldOps(this.field.ops, {
          op: "asset.register",
          assetId,
          name: `${c.tag} ${c.name}`.slice(0, 120),
          kind: KINDS[c.kind].label,
          siteId: site.id,
        });
      progress(++done, total);
    }
    for (const c of commands) {
      const cmd =
        c.op === "entity.define" && c.entityId && linked.has(c.entityId)
          ? { ...c, physicalAssetId: `asset-${c.entityId}` }
          : c;
      await executeTwin({ ledger: this.kernel, now: () => epoch }, cmd);
      progress(++done, total);
    }
    this.tick = 0;
    localStorage.setItem(this.tickKey(), "0");
    this.refreshSim();
    this.emit();
  }

  /** Human decision (approval gate), then the keyed outbox runs the effect for approvals made here. */
  async decideTrigger(
    triggerId: string,
    decision: "approve" | "reject",
    note: string,
  ): Promise<void> {
    await this.run({ op: "trigger.decide", triggerId, decision, note });
    if (decision === "approve") await this.executeOutbox();
  }

  /**
   * Keyed outbox (R6.3): approved by this device and not executed → create the work order with a deterministic
   * id (idempotent), then record the execution. A crash between the two is repaired on the next open.
   */
  async executeOutbox(): Promise<string[]> {
    if (this.outboxRunning) return [];
    this.outboxRunning = true;
    const done: string[] = [];
    try {
      for (const t of this.kernel.rows("tw_triggers")) {
        if (
          t["status"] !== "approved" ||
          t["decidedDev"] !== this.field.signer.deviceId ||
          t["effect"]
        )
          continue;
        const workOrderId = `wo-${t.id}`;
        if (!this.kernel.get("fo_workorders", workOrderId)) {
          const entity = this.kernel.get("tw_entities", String(t["entityId"]));
          const assetId =
            typeof entity?.["physicalAssetId"] === "string" &&
            this.kernel.get("rm_assets", entity["physicalAssetId"])
              ? entity["physicalAssetId"]
              : null;
          const siteId = assetId ? undefined : this.kernel.rows("rm_sites")[0]?.id;
          const label = kindDef(String(entity?.["kind"]))?.label ?? "entity";
          await executeFieldOps(this.field.ops, {
            op: "workorder.create",
            workOrderId,
            title: String(t["title"]).slice(0, 200),
            description:
              `Created from TwinForge trigger ${t.id} after approval by ${String(t["decidedBy"])}. ${label} ${String(entity?.["tag"] ?? "")}. ${String(t["rationale"])}${t["simulated"] === true ? " Source telemetry was SIMULATED." : ""}`.slice(
                0,
                4000,
              ),
            priority:
              t["priority"] === "critical"
                ? "critical"
                : t["priority"] === "high"
                  ? "high"
                  : "normal",
            assetId,
            ...(siteId ? { siteId } : {}),
            dueDay: null,
            requiresApproval: false,
            origin: null,
          });
        }
        await executeTwin(this.ctx(), {
          op: "trigger.recordExecution",
          triggerId: t.id,
          effect: { type: "workorder", id: workOrderId },
        });
        done.push(workOrderId);
      }
    } finally {
      this.outboxRunning = false;
    }
    if (done.length) this.emit();
    return done;
  }

  // ------------------------------------------------------------------ views

  liveView(): TwinView {
    const model = this.model();
    const alerts = this.kernel.rows("tw_alerts");
    const openAlerts = openAlertsFrom(alerts);
    const tRef = this.now();
    return {
      model,
      states: deriveStates({
        model,
        openAlerts,
        lastReading: (s) => this.latest.get(s)?.t ?? null,
        simulatedStream: (s) => this.latest.get(s)?.simulated ?? true,
        tRef,
        staleMs: this.engine.staleMs,
      }),
      openAlerts,
      alerts,
      triggers: this.kernel.rows("tw_triggers"),
      scenarios: runsFromRows(this.kernel.rows("tw_scenarios")),
      tRef,
      latest: this.latest,
      historical: null,
    };
  }

  private cachedTimeline: { size: number; tl: Timeline } | null = null;

  timeline(): Timeline {
    const size = this.kernel.status().events;
    if (this.cachedTimeline?.size !== size)
      this.cachedTimeline = { size, tl: timeline(this.kernel) };
    return this.cachedTimeline.tl;
  }

  /** Reconstruct the twin at twin-clock time T (read-only, no effects). */
  async historicalView(at: number): Promise<TwinView> {
    const view = reconstructAt(this.timeline(), at);
    const model = buildModel(view as RowSource);
    const latest = new Map<string, Reading>();
    for (const s of model.streams.keys()) {
      const r = await this.readingAt(s, at);
      if (r) latest.set(s, r);
    }
    const alerts = view.rows("tw_alerts");
    const openAlerts = openAlertsFrom(alerts);
    return {
      model,
      states: deriveStates({
        model,
        openAlerts,
        lastReading: (s) => latest.get(s)?.t ?? null,
        simulatedStream: () => true,
        tRef: at,
        staleMs: this.engine.staleMs,
      }),
      openAlerts,
      alerts,
      triggers: view.rows("tw_triggers"),
      scenarios: runsFromRows(view.rows("tw_scenarios")),
      tRef: at,
      latest,
      historical: { at, events: view.eventCount },
    };
  }

  /** Latest reading at or before T: from the store, or regenerated from the simulator when pruned. */
  async readingAt(streamId: string, at: number): Promise<Reading | null> {
    const stored = await this.store.latest(streamId, at);
    if (stored && at - stored.t <= this.engine.staleMs) return stored;
    const sim = this.sim;
    // Inside the retention window a missing reading is real silence (e.g. a disconnection): keep it missing.
    if (!sim || at >= this.now() - RETENTION_MS) return stored;
    const tick = sim.tickAt(at);
    return sim.sampleRange(streamId, Math.max(0, tick - 20), tick).at(-1) ?? stored;
  }

  /** Readings of a stream in [from, to]; the part older than local retention is regenerated (SIMULATED). */
  async series(
    streamId: string,
    from: number,
    to: number,
  ): Promise<{ readings: Reading[]; regeneratedBefore: number | null }> {
    const stored = await this.store.range(streamId, from, to);
    const sim = this.sim;
    const firstStored = stored[0]?.t ?? Number.POSITIVE_INFINITY;
    if (!sim || firstStored <= from + sim.config.periodMs)
      return { readings: stored, regeneratedBefore: null };
    const end = Math.min(to, firstStored - 1);
    const fromTick = Math.max(0, sim.tickAt(from));
    const toTick = sim.tickAt(end);
    if (toTick - fromTick > 20_000) return { readings: stored, regeneratedBefore: null };
    const regenerated = sim
      .sampleRange(streamId, fromTick, toTick)
      .filter((r) => r.t >= from && r.t < firstStored);
    return {
      readings: [...regenerated, ...stored],
      regeneratedBefore: regenerated.length ? firstStored : null,
    };
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    void this.disconnectMqtt();
  }
}

const runtimes = new Map<string, Promise<TwinRuntime>>();

export function openTwin(field: Runtime): Promise<TwinRuntime> {
  let r = runtimes.get(field.meta.ws);
  if (!r) {
    r = TwinRuntime.open(field);
    runtimes.set(field.meta.ws, r);
  }
  return r;
}
