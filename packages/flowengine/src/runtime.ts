/**
 * FlowRuntime: drives the instances this device owns. It reads the projection, asks the pure interpreter for
 * the next action and turns actions into signed ledger events and connector calls (R4, R5).
 *
 * - Effects only run here, never in the projector, so replays and rebuilds never execute anything (P-REPL-2).
 * - At most one invocation per step key is in flight on this node (P-WF-2).
 * - `workflow.step.started` is written before a connector runs (write-ahead record, P-WF-6).
 * - Unavailable services: the step is durably deferred; offline-capable steps of other instances continue.
 */
import {
  asText,
  sha256Hex,
  utf8,
  type AppendCommand,
  type Row,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import type { Locality } from "./catalog";
import type { IrNode, WorkflowIR } from "./compile";
import type { Connector, ConnectorResult } from "./connectors";
import { evaluate, truthy, type Expr, type Value } from "./expr";
import { backoffMs, plan, type PlanAction } from "./interpreter";
import { irOf, TERMINAL, type Step } from "./projector";

export interface FlowLedger {
  append(command: AppendCommand): Promise<SignedEvent>;
  get(table: string, id: string): Row | undefined;
  rows(table: string): Row[];
  linearized(): SignedEvent[];
  eventStatus(id: string): string;
  subscribe(listener: () => void): () => void;
  status(): { events: number };
}

export interface Connectivity {
  available(locality: Locality): boolean;
  subscribe(listener: () => void): () => void;
}

export const alwaysOnline: Connectivity = {
  available: () => true,
  subscribe: () => () => undefined,
};

export interface FlowRuntimeOptions {
  ledger: FlowLedger;
  deviceId: string;
  connectors: readonly Connector[];
  connectivity?: Connectivity;
  clock?: () => number;
  /** Pump interval for timers, retries and schedules (ms). 0 disables the timer (tests pump manually). */
  tickMs?: number;
  maxActionsPerInstance?: number;
  /** Connector timeout guard (ms) in addition to per-node timeouts. */
  effectTimeoutMs?: number;
}

export interface RuntimeStats {
  pumps: number;
  started: number;
  effects: number;
  deferred: number;
  deadLetters: number;
  errors: string[];
}

export const instanceIdFor = (defId: string, version: number, source: string): string =>
  `wfi-${sha256Hex(utf8(`${defId}|${String(version)}|${source}`)).slice(0, 24)}`;

export class FlowRuntime {
  readonly stats: RuntimeStats = {
    pumps: 0,
    started: 0,
    effects: 0,
    deferred: 0,
    deadLetters: 0,
    errors: [],
  };
  /** Step keys with a connector call in flight on this node. */
  readonly inFlight = new Set<string>();
  private readonly connectors: Map<string, Connector>;
  private readonly connectivity: Connectivity;
  private readonly clock: () => number;
  private lastNow = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private running = false;
  private unsubscribe: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private scannedEvents = -1;
  private readonly seenTriggers = new Set<string>();
  private pending = false;
  private aborts = new Map<string, AbortController>();
  private listeners = new Set<() => void>();
  /** Instances whose last action the projection refused, by progress signature (no retry until it changes). */
  private readonly stuck = new Map<string, string>();

  constructor(private readonly o: FlowRuntimeOptions) {
    this.connectors = new Map(o.connectors.map((c) => [c.type, c]));
    this.connectivity = o.connectivity ?? alwaysOnline;
    this.clock = o.clock ?? (() => Date.now());
  }

  /** Monotonic guard: a clock set backwards never moves the runtime's notion of time back. */
  now(): number {
    this.lastNow = Math.max(this.lastNow, Math.trunc(this.clock()));
    return this.lastNow;
  }

  get active(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribe.push(
      this.o.ledger.subscribe(() => {
        this.schedulePump();
      }),
    );
    this.unsubscribe.push(
      this.connectivity.subscribe(() => {
        this.schedulePump();
      }),
    );
    const tick = this.o.tickMs ?? 1000;
    if (tick > 0)
      this.timer = setInterval(() => {
        this.schedulePump();
      }, tick);
    this.schedulePump();
  }

  /** Stop executing. In-flight connector calls are abandoned (their results are never recorded). */
  stop(): void {
    this.running = false;
    for (const u of this.unsubscribe) u();
    this.unsubscribe = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.aborts.values()) a.abort();
    this.aborts.clear();
    this.inFlight.clear();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private schedulePump(): void {
    if (!this.running || this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      void this.pump();
    });
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async append(
    type: string,
    instanceId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      await this.o.ledger.append({
        type,
        aggregate: { type: "wf_instance", id: instanceId },
        payload: { ...payload, at: this.now() },
      });
      return true;
    } catch (e) {
      this.stats.errors = [
        ...this.stats.errors,
        `${type}: ${e instanceof Error ? e.message : String(e)}`,
      ].slice(-30);
      return false;
    }
  }

  /** Start an instance (manual, test, or from a trigger). Idempotent per instance id. */
  async startInstance(
    defId: string,
    version: number,
    ir: WorkflowIR,
    trigger: { kind: string; eventId: string | null; slot: number | null; data: Value },
    source: string,
  ): Promise<string | null> {
    const id = instanceIdFor(defId, version, source);
    if (this.o.ledger.get("wf_instances", id)) return id;
    const ok = await this.append("workflow.instance.started", id, {
      defId,
      version,
      irHash: ir.hash,
      trigger,
      epoch: 1,
    });
    if (ok) this.stats.started++;
    return ok ? id : null;
  }

  /** One pass: start triggered instances, then advance every instance this device owns. */
  pump(): Promise<void> {
    return this.exclusive(async () => {
      if (!this.running) return;
      this.stats.pumps++;
      await this.scanTriggers();
      const mine = this.o.ledger
        .rows("wf_instances")
        .filter((r) => r["owner"] === this.o.deviceId && !TERMINAL.has(asText(r["status"])))
        .sort((a, b) => queuedAt(a) - queuedAt(b) || (a.id < b.id ? -1 : 1));
      for (const row of mine) await this.advance(row.id);
      for (const l of this.listeners) l();
    });
  }

  // ------------------------------------------------------------------ triggers

  private async scanTriggers(): Promise<void> {
    const defs = this.o.ledger
      .rows("wf_definitions")
      .filter((d) => d["enabled"] === true && Number(d["latestValid"]) > 0);
    if (!defs.length) return;
    const now = this.now();
    const size = this.o.ledger.status().events;
    const scanEvents = size !== this.scannedEvents;
    this.scannedEvents = size;
    const events = scanEvents ? this.o.ledger.linearized() : [];
    for (const d of defs) {
      const version = Number(d["latestValid"]);
      const ir = irOf(this.o.ledger, d.id, version);
      const vrow = this.o.ledger.get("wf_versions", `${d.id}@${String(version)}`);
      if (!ir || !vrow) continue;
      const trig = ir.nodes[ir.trigger];
      if (!trig) continue;
      const c = trig.config;
      if (trig.type === "trigger.schedule") {
        if (d["publisherDev"] !== this.o.deviceId) continue;
        const every = Number(c["everyMinutes"]) * 60_000;
        const slot = Math.floor(now / every);
        // Only slots that begin after publication, and only the current one (no backfill).
        if (slot * every < Number(vrow["at"])) continue;
        await this.startInstance(
          d.id,
          version,
          ir,
          { kind: "schedule", eventId: null, slot, data: { slot, firesAt: slot * every } },
          `slot:${String(slot)}`,
        );
        continue;
      }
      if (trig.type !== "trigger.event" && trig.type !== "trigger.threshold") continue;
      const since = Number(vrow["publishedLamport"]);
      for (const e of events) {
        if (e.header.lamport <= since) continue;
        const key = `${d.id}@${String(version)}:${e.id}`;
        if (this.seenTriggers.has(key)) continue;
        this.seenTriggers.add(key);
        // SUSPECT, pending or quarantined events never start workflows (R6 of the previous revision).
        if (this.o.ledger.eventStatus(e.id) !== "VALID") continue;
        if (c["startOn"] !== "any" && e.header.dev !== this.o.deviceId) continue;
        const data: Value = {
          eventType: e.header.type,
          eventId: e.id,
          actor: e.header.actor,
          aggregate: e.header.agg.id,
          payload: e.payload,
        };
        if (!matches(trig, e.header.type, data)) continue;
        await this.startInstance(
          d.id,
          version,
          ir,
          {
            kind: trig.type === "trigger.threshold" ? "threshold" : "event",
            eventId: e.id,
            slot: null,
            data,
          },
          `event:${e.id}`,
        );
      }
    }
  }

  // ------------------------------------------------------------------ execution

  private async advance(instanceId: string): Promise<void> {
    const max = this.o.maxActionsPerInstance ?? 50;
    for (let i = 0; i < max && this.running; i++) {
      const row = this.o.ledger.get("wf_instances", instanceId);
      if (row?.["owner"] !== this.o.deviceId || TERMINAL.has(asText(row["status"]))) return;
      if (this.stuck.get(instanceId) === progressOf(row)) return; // refused before and nothing changed since
      this.stuck.delete(instanceId);
      const ir = irOf(this.o.ledger, asText(row["defId"]), Number(row["version"]));
      if (!ir) return;
      const action = plan(ir, row, { now: this.now() });
      const ignoredBefore = Number(row["ignored"] ?? 0);
      if (!(await this.act(row, action))) return;
      // Safety net: an action the projection refused would be planned again forever. Stop and report it.
      if (Number(this.o.ledger.get("wf_instances", instanceId)?.["ignored"] ?? 0) > ignoredBefore) {
        this.stats.errors = [
          ...this.stats.errors,
          `${instanceId}: ${action.kind} was not accepted by the projection`,
        ].slice(-30);
        this.stuck.set(instanceId, progressOf(row));
        return;
      }
    }
  }

  /** Perform one action. Returns true when the instance may have more work right now. */
  private async act(row: Row, a: PlanAction): Promise<boolean> {
    const epoch = Number(row["epoch"]);
    switch (a.kind) {
      case "none":
      case "wait":
        return false;
      case "finish":
        return this.append("workflow.instance.finished", row.id, {
          status: a.status,
          reason: a.reason,
          epoch,
        });
      case "complete":
        return this.append("workflow.step.completed", row.id, {
          stepKey: a.stepKey,
          nodeId: a.nodeId,
          port: a.port,
          output: a.output,
          epoch,
        });
      case "defer":
        return this.append("workflow.step.deferred", row.id, {
          stepKey: a.stepKey,
          nodeId: a.nodeId,
          reason: a.reason,
          until: a.until,
          epoch,
        });
      case "request-approval":
        return this.append("workflow.approval.requested", row.id, {
          stepKey: a.stepKey,
          nodeId: a.nodeId,
          prompt: a.prompt,
          preview: a.preview,
          paramsHash: a.paramsHash,
          expiresAt: a.expiresAt,
          epoch,
        });
      case "deadletter": {
        const ok = await this.append("workflow.step.deadlettered", row.id, {
          stepKey: a.stepKey,
          nodeId: a.nodeId,
          reason: a.reason,
          error: a.error.slice(0, 1000),
          epoch,
        });
        if (ok) this.stats.deadLetters++;
        return false;
      }
      case "execute":
        return this.execute(row, a, epoch);
    }
  }

  private async execute(
    row: Row,
    a: Extract<PlanAction, { kind: "execute" }>,
    epoch: number,
  ): Promise<boolean> {
    if (this.inFlight.has(a.stepKey)) return false; // P-WF-2
    const steps = row["steps"] as unknown as Record<string, Step>;
    const step = steps[a.stepKey];
    if (a.node.locality !== "offline" && !this.connectivity.available(a.node.locality)) {
      const reason = a.node.locality === "edge" ? "edge-unavailable" : "cloud-unavailable";
      if (step?.state === "deferred" && step.deferReason === reason) return false;
      const ok = await this.append("workflow.step.deferred", row.id, {
        stepKey: a.stepKey,
        nodeId: a.nodeId,
        reason,
        until: null,
        epoch,
      });
      if (ok) this.stats.deferred++;
      return false;
    }
    const connector = this.connectors.get(a.node.type);
    if (!connector) {
      await this.append("workflow.step.deadlettered", row.id, {
        stepKey: a.stepKey,
        nodeId: a.nodeId,
        reason: "permanent",
        error: `no ${a.node.type} connector on this device`,
        epoch,
      });
      this.stats.deadLetters++;
      return false;
    }
    // Write-ahead record before the effect (P-WF-6).
    if (
      !(await this.append("workflow.step.started", row.id, {
        stepKey: a.stepKey,
        nodeId: a.nodeId,
        attempt: a.attempt,
        input: a.input,
        epoch,
      }))
    )
      return false;
    this.inFlight.add(a.stepKey);
    const abort = new AbortController();
    this.aborts.set(a.stepKey, abort);
    const timeoutMs =
      typeof a.node.config["timeoutMs"] === "number"
        ? a.node.config["timeoutMs"]
        : (this.o.effectTimeoutMs ?? 30_000);
    const timer = setTimeout(() => {
      abort.abort(new Error(`timed out after ${String(timeoutMs)} ms`));
    }, timeoutMs);
    this.stats.effects++;
    // Run the effect outside the pump lock so offline steps of other instances keep moving.
    void connector
      .execute(a.input, {
        idempotencyKey: a.idempotencyKey,
        stepKey: a.stepKey,
        attempt: a.attempt,
        node: a.node,
        signal: abort.signal,
      })
      .catch((e: unknown): ConnectorResult => ({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        retryable: a.node.idempotency !== "none",
        ambiguous: a.node.idempotency === "none",
      }))
      .then((r) => {
        clearTimeout(timer);
        return this.exclusive(async () => {
          // A stopped runtime (crash simulation, page close) never records late results.
          if (!this.running || this.aborts.get(a.stepKey) !== abort) return;
          this.aborts.delete(a.stepKey);
          await this.record(row.id, a, epoch, r);
          this.inFlight.delete(a.stepKey);
        });
      })
      .finally(() => {
        this.schedulePump();
      });
    return false;
  }

  private async record(
    instanceId: string,
    a: Extract<PlanAction, { kind: "execute" }>,
    epoch: number,
    result: ConnectorResult,
  ): Promise<void> {
    const base = { stepKey: a.stepKey, nodeId: a.nodeId, epoch };
    // A connector may pick a branch, but only one the node declares.
    const r: ConnectorResult =
      result.ok && !((result.port ?? "next") in a.node.next)
        ? {
            ok: false,
            error: `connector chose an undeclared port "${String(result.port)}"`,
            retryable: false,
            ambiguous: false,
          }
        : result;
    if (r.ok) {
      await this.append("workflow.step.completed", instanceId, {
        ...base,
        port: r.port ?? "next",
        output: r.output,
      });
      return;
    }
    const error = r.error.slice(0, 1000);
    if (r.ambiguous) {
      await this.append("workflow.step.failed", instanceId, {
        ...base,
        attempt: a.attempt,
        error,
        retryable: false,
        retryAt: null,
      });
      await this.append("workflow.step.deadlettered", instanceId, {
        ...base,
        reason: "ambiguous",
        error,
      });
      this.stats.deadLetters++;
      return;
    }
    if (!r.retryable) {
      await this.append("workflow.step.failed", instanceId, {
        ...base,
        attempt: a.attempt,
        error,
        retryable: false,
        retryAt: null,
      });
      await this.append("workflow.step.deadlettered", instanceId, {
        ...base,
        reason: "permanent",
        error,
      });
      this.stats.deadLetters++;
      return;
    }
    const last = a.attempt >= a.node.retry.maxAttempts;
    await this.append("workflow.step.failed", instanceId, {
      ...base,
      attempt: a.attempt,
      error,
      retryable: !last,
      retryAt: last ? null : this.now() + backoffMs(a.node, a.stepKey, a.attempt),
    });
    if (last) {
      await this.append("workflow.step.deadlettered", instanceId, {
        ...base,
        reason: "attempts",
        error,
      });
      this.stats.deadLetters++;
    }
  }
}

function progressOf(r: Row): string {
  return `${asText(r["cursor"])}|${asText(r["stepsRun"])}|${asText(r["status"])}|${asText(r["epoch"])}`;
}

function queuedAt(r: Row): number {
  const cursor = r["cursor"];
  const s =
    typeof cursor === "string"
      ? (r["steps"] as unknown as Record<string, Step>)[`${r.id}:${cursor}`]
      : undefined;
  return s?.state === "deferred" ? s.firstAt : Number(r["startedAt"] ?? 0);
}

/** Does a candidate ledger event satisfy an event or threshold trigger? Pure. */
export function matches(trig: IrNode, eventType: string, data: Value): boolean {
  const c = trig.config;
  const payload = (data as { payload?: Record<string, Value> }).payload ?? {};
  if (trig.type === "trigger.event") {
    if (eventType !== c["eventType"]) return false;
    const where = c["where"];
    if (where === null || where === undefined) return true;
    try {
      return truthy(evaluate(where as Expr, { event: data }).value);
    } catch {
      return false;
    }
  }
  if (trig.type === "trigger.threshold") {
    if (eventType !== "twin.alert.raised") return false;
    if (!((c["severities"] as string[] | undefined) ?? []).includes(asText(payload["severity"])))
      return false;
    if (typeof c["metric"] === "string" && c["metric"] !== "" && payload["metric"] !== c["metric"])
      return false;
    const ids = c["entityIds"] as string[] | null | undefined;
    if (ids?.length && !ids.includes(asText(payload["entityId"]))) return false;
    if (
      typeof c["minValue"] === "number" &&
      !(typeof payload["value"] === "number" && payload["value"] >= c["minValue"])
    )
      return false;
    return true;
  }
  return false;
}
