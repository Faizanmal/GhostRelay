import { asText } from "@ghostrelay/kernel/core";
/**
 * Telemetry engine (R2, R4, R6.1): validate → store → evaluate rules → append alert events → propose triggers.
 * Effects stop at the ledger: proposals need a human decision before anything runs (R6.2).
 */
import type { AppendCommand, Row, SignedEvent } from "@ghostrelay/kernel/core";
import { dependencyGraph, rootCauses } from "./graph";
import type { TwinModel } from "./model";
import {
  alertKey,
  evaluatorFor,
  rulesFor,
  staleRuleId,
  type Evaluator,
  type Transition,
} from "./rules";
import { openAlertsFrom } from "./state";
import { validateBatch, type Reading, type RejectReason, type TelemetryStore } from "./telemetry";

/** The subset of the kernel the engine needs (dependency inversion; tests may pass a fake). */
export interface TwinLedger {
  append(command: AppendCommand): Promise<SignedEvent>;
  get(table: string, id: string): Row | undefined;
  rows(table: string): Row[];
}

export interface EngineOptions {
  /** A stream without readings for this long (twin clock) is stale. Default 15 s. */
  staleMs?: number;
  /** Readings replayed from the store to warm detectors on start. Default 5 min. */
  warmMs?: number;
  /** Propose maintenance work orders for critical alerts on high/critical entities. Default true. */
  proposeTriggers?: boolean;
  /**
   * A critical alert must stay open this long (twin clock) before a proposal, so near-simultaneous upstream
   * failures are known and only root causes get proposals. Default 20 s.
   */
  settleMs?: number;
}

export interface EngineStats {
  accepted: number;
  duplicates: number;
  rejected: Partial<Record<RejectReason, number>>;
  raised: number;
  cleared: number;
  dedupSkipped: number;
  proposals: number;
  suppressedProposals: number;
  appendErrors: string[];
  lastReadingAt: number | null;
}

export interface IngestOutcome {
  accepted: number;
  rejected: { reason: RejectReason; detail: string }[];
  transitions: Transition[];
}

export const triggerIdFor = (key: string): string => `trg-${key.slice(0, 24)}`;

const SEVERE = new Set(["high", "critical"]);

export class TwinEngine {
  private evaluators = new Map<string, Evaluator[]>();
  private readonly lastSeen = new Map<string, number>();
  private readonly lastSimulated = new Map<string, boolean>();
  private readonly staleKeys = new Map<string, string>();
  private startT: number | null = null;
  private signature = "";
  private queue: Promise<unknown> = Promise.resolve();
  readonly staleMs: number;
  readonly warmMs: number;
  readonly stats: EngineStats = {
    accepted: 0,
    duplicates: 0,
    rejected: {},
    raised: 0,
    cleared: 0,
    dedupSkipped: 0,
    proposals: 0,
    suppressedProposals: 0,
    appendErrors: [],
    lastReadingAt: null,
  };

  constructor(
    private readonly ledger: TwinLedger,
    readonly store: TelemetryStore,
    private readonly model: () => TwinModel,
    private readonly options: EngineOptions = {},
  ) {
    this.staleMs = options.staleMs ?? 15_000;
    this.warmMs = options.warmMs ?? 300_000;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** (Re)build evaluators when the stream set changes; resumes alerts that are open in the ledger. */
  private syncModel(): TwinModel {
    const model = this.model();
    const sig = [...model.streams.values()]
      .map((s) => `${s.streamId}:${s.metric}:${model.entities.get(s.entityId)?.kind ?? ""}`)
      .sort()
      .join(",");
    if (sig === this.signature) return model;
    this.signature = sig;
    const next = new Map<string, Evaluator[]>();
    for (const s of model.streams.values()) {
      const e = model.entities.get(s.entityId);
      if (!e) continue;
      next.set(
        s.streamId,
        this.evaluators.get(s.streamId) ??
          rulesFor(e.kind, s.metric).map((rule) =>
            evaluatorFor(rule, { entityId: e.id, streamId: s.streamId, metric: s.metric }),
          ),
      );
    }
    this.evaluators = next;
    this.resumeOpenAlerts();
    return model;
  }

  private resumeOpenAlerts(): void {
    for (const a of this.ledger.rows("tw_alerts")) {
      if (a["open"] !== true) continue;
      const streamId = asText(a["streamId"]);
      const ruleId = asText(a["ruleId"]);
      if (ruleId.startsWith("stale-")) {
        this.staleKeys.set(streamId, a.id);
        continue;
      }
      const ev = this.evaluators.get(streamId)?.find((x) => x.ruleId === ruleId);
      if (ev?.raisedKey === null) ev.resume(a.id);
    }
  }

  /**
   * Warm detectors from stored readings up to `tRef` (after a restart). Transitions found while warming are
   * not appended; afterwards the ledger decides which alerts are open, and evaluators resume those keys.
   */
  warm(tRef: number): Promise<void> {
    return this.exclusive(async () => {
      this.signature = "";
      this.evaluators = new Map();
      const model = this.syncModel();
      for (const s of model.streams.values()) {
        const readings = await this.store.range(s.streamId, Math.max(0, tRef - this.warmMs), tRef);
        for (const r of readings)
          for (const ev of this.evaluators.get(s.streamId) ?? []) ev.feed(r);
        const last = readings.at(-1);
        if (last) {
          this.lastSeen.set(s.streamId, last.t);
          this.lastSimulated.set(s.streamId, last.simulated);
        }
      }
      for (const a of this.ledger.rows("tw_alerts")) {
        if (a["open"] !== true || asText(a["ruleId"]).startsWith("stale-")) continue;
        const ev = this.evaluators
          .get(asText(a["streamId"]))
          ?.find((x) => x.ruleId === a["ruleId"]);
        if (ev && ev.raisedKey !== a.id) ev.resume(a.id);
      }
      this.startT ??= tRef;
    });
  }

  lastReading(streamId: string): number | null {
    return this.lastSeen.get(streamId) ?? null;
  }

  isSimulated(streamId: string): boolean {
    return this.lastSimulated.get(streamId) ?? true;
  }

  /** Ingest a batch (any source), evaluate, and record transitions in the ledger. */
  ingest(raw: readonly unknown[], tRef?: number): Promise<IngestOutcome> {
    return this.exclusive(async () => {
      const model = this.syncModel();
      const v = validateBatch(raw, { streams: new Set(model.streams.keys()) });
      for (const r of v.rejected)
        this.stats.rejected[r.reason] = (this.stats.rejected[r.reason] ?? 0) + 1;
      const fresh = await this.store.put(v.accepted);
      this.stats.duplicates += v.accepted.length - fresh.length;
      this.stats.accepted += fresh.length;
      const transitions: Transition[] = [];
      const ordered = [...fresh].sort((a, b) => a.t - b.t || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0));
      for (const r of ordered) transitions.push(...this.evaluate(r));
      const now = tRef ?? Math.max(this.stats.lastReadingAt ?? 0, ...ordered.map((r) => r.t));
      this.startT ??= now;
      await this.apply(transitions);
      return { accepted: fresh.length, rejected: v.rejected, transitions };
    });
  }

  private evaluate(r: Reading): Transition[] {
    const out: Transition[] = [];
    const last = this.lastSeen.get(r.s);
    if (last !== undefined && r.t <= last) return out; // late reading: stored, not evaluated
    this.lastSeen.set(r.s, r.t);
    this.lastSimulated.set(r.s, r.simulated);
    this.stats.lastReadingAt = Math.max(this.stats.lastReadingAt ?? 0, r.t);
    const staleKey = this.staleKeys.get(r.s);
    const info = this.model().streams.get(r.s);
    if (staleKey && info) {
      this.staleKeys.delete(r.s);
      out.push({
        kind: "clear",
        key: staleKey,
        ruleId: staleRuleId(info.metric),
        entityId: info.entityId,
        streamId: r.s,
        metric: info.metric,
        severity: "stale",
        detector: "staleness",
        value: r.v,
        threshold: null,
        windowStart: 0,
        t: r.t,
        detail: "telemetry resumed",
      });
    }
    for (const ev of this.evaluators.get(r.s) ?? []) {
      const tr = ev.feed(r);
      if (tr) out.push(tr);
    }
    return out;
  }

  /** Staleness check against T_ref (R4.3). */
  tick(tRef: number): Promise<Transition[]> {
    return this.exclusive(async () => {
      const model = this.syncModel();
      this.startT ??= tRef;
      const transitions: Transition[] = [];
      for (const s of model.streams.values()) {
        if (this.staleKeys.has(s.streamId)) continue;
        const last = this.lastSeen.get(s.streamId) ?? this.startT;
        if (tRef - last <= this.staleMs) continue;
        const ruleId = staleRuleId(s.metric);
        const key = alertKey(ruleId, s.entityId, last);
        this.staleKeys.set(s.streamId, key);
        transitions.push({
          kind: "raise",
          key,
          ruleId,
          entityId: s.entityId,
          streamId: s.streamId,
          metric: s.metric,
          severity: "stale",
          detector: "staleness",
          value: null,
          threshold: this.staleMs,
          windowStart: last,
          t: tRef,
          detail: `No ${s.metric} reading for more than ${String(Math.round(this.staleMs / 1000))} s`,
        });
      }
      await this.apply(transitions);
      await this.proposeDue(tRef, model);
      return transitions;
    });
  }

  private async append(command: AppendCommand): Promise<boolean> {
    try {
      await this.ledger.append(command);
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.stats.appendErrors = [...this.stats.appendErrors, `${command.type}: ${msg}`].slice(-20);
      return false;
    }
  }

  private async apply(transitions: readonly Transition[]): Promise<void> {
    for (const tr of transitions) {
      const row = this.ledger.get("tw_alerts", tr.key);
      const simulated = this.isSimulated(tr.streamId);
      if (tr.kind === "raise") {
        if (row?.["open"] === true) {
          this.stats.dedupSkipped++;
          continue;
        }
        const ok = await this.append({
          type: "twin.alert.raised",
          aggregate: { type: "twin_alert", id: tr.key },
          payload: {
            ruleId: tr.ruleId,
            entityId: tr.entityId,
            streamId: tr.streamId,
            metric: tr.metric,
            severity: tr.severity,
            detector: tr.detector,
            value: tr.value,
            threshold: tr.threshold,
            windowStart: tr.windowStart,
            detail: tr.detail.slice(0, 300),
            simulated,
            at: tr.t,
          },
        });
        if (ok) this.stats.raised++;
      } else {
        if (row?.["open"] !== true) {
          this.stats.dedupSkipped++;
          continue;
        }
        const ok = await this.append({
          type: "twin.alert.cleared",
          aggregate: { type: "twin_alert", id: tr.key },
          payload: { value: tr.value, simulated, at: tr.t },
        });
        if (ok) this.stats.cleared++;
      }
    }
  }

  private readonly suppressed = new Set<string>();

  /**
   * Root-cause proposals (R6.1), derived from the ledger so they survive restarts: an open critical threshold
   * alert on a high/critical entity, open for `settleMs`, on an entity that is not down because of another
   * failure and has no pending or approved proposal. Deterministic ids deduplicate across nodes.
   */
  private async proposeDue(tRef: number, model: TwinModel): Promise<void> {
    if (this.options.proposeTriggers === false) return;
    const settle = this.options.settleMs ?? 20_000;
    const alertRows = this.ledger.rows("tw_alerts");
    const open = openAlertsFrom(alertRows).filter((a) => a.severity === "crit");
    if (!open.length) return;
    // Dependents recover a few seconds after their upstream (their own windows and hold times). An upstream
    // critical alert that cleared recently still explains them, so they are not proposed as root causes.
    const recent = alertRows
      .filter(
        (r) =>
          r["severity"] === "crit" &&
          r["open"] !== true &&
          typeof r["clearedAt"] === "number" &&
          tRef - r["clearedAt"] <= 3 * settle,
      )
      .map((r) => asText(r["entityId"]));
    const downstream = rootCauses(
      dependencyGraph(model),
      new Set([...open.map((a) => a.entityId), ...recent]),
    ).impacted;
    const pending = new Set(
      this.ledger
        .rows("tw_triggers")
        .filter((t) => t["status"] === "proposed" || t["status"] === "approved")
        .map((t) => asText(t["entityId"])),
    );
    const rows = new Map(this.ledger.rows("tw_alerts").map((r) => [r.id, r]));
    for (const a of open.sort((x, y) => x.raisedAt - y.raisedAt || (x.key < y.key ? -1 : 1))) {
      if (tRef - a.raisedAt < settle || pending.has(a.entityId)) continue;
      if (rows.get(a.key)?.["detector"] !== "threshold") continue;
      const entity = model.entities.get(a.entityId);
      if (!entity || !SEVERE.has(entity.criticality)) continue;
      const id = triggerIdFor(a.key);
      if (this.ledger.get("tw_triggers", id)) continue;
      const cause = downstream.get(a.entityId);
      if (cause) {
        if (!this.suppressed.has(a.key)) {
          this.suppressed.add(a.key);
          this.stats.suppressedProposals++;
        }
        continue;
      }
      const ok = await this.append({
        type: "twin.trigger.proposed",
        aggregate: { type: "twin_trigger", id },
        payload: {
          alertKey: a.key,
          entityId: entity.id,
          workflow: "maintenance_workorder",
          title: `Inspect ${entity.tag} ${entity.name}`.slice(0, 200),
          priority: entity.criticality === "critical" ? "critical" : "high",
          rationale:
            `${a.detail}. Root cause candidate: no failed upstream dependency after ${String(Math.round(settle / 1000))} s.`.slice(
              0,
              600,
            ),
          simulated: a.simulated,
          at: tRef,
        },
      });
      if (ok) {
        this.stats.proposals++;
        pending.add(a.entityId);
      }
    }
  }
}
