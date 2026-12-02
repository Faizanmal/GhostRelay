"use client";
/**
 * Browser host for TimeMachine (ADR 0029). Composition root: wires the read-only reconstruction engine to this
 * device's ledger with the same projector set and event registry as the live kernel, a guarded ledger view
 * (every write is refused), the twin lens, GhostMind's investigation assistant, and local storage for
 * checkpoints, snapshots, receipts and investigation workspaces.
 */
import type { ChatProvider } from "@ghostrelay/mind";
import {
  CheckpointIndex,
  Fork,
  ReceiptRecorder,
  Replayer,
  compareAlternatives,
  createSnapshot,
  flagsOf,
  guardLedger,
  prepare,
  recordSession,
  type AlternativesComparison,
  type Cut,
  type GuardedLedger,
  type InvestigationWorkspace,
  type PreparedLedger,
  type ResolvedCut,
  type ScenarioDefinition,
  type ScenarioResult,
  type SessionMode,
  type SnapshotRecord,
  type SuspectPolicy,
} from "@ghostrelay/timemachine";
import { DexieTimeMachineStore } from "@ghostrelay/timemachine/dexie";
import type { Runtime } from "@/lib/field/runtime";
import {
  investigate,
  interpretScenario,
  type CutStats,
  type InvestigationReport,
  type InterpretationReport,
} from "./assistant";
import { replayProjectors, replayRegistry } from "./composition";
import { historicalDataPort } from "./historical-port";
import { recoveryAlternatives, twinClockAt, twinLens, type TwinLensView } from "./twin-lens";

const CHECKPOINT_EVERY = 256;

export class TimeMachineApp {
  readonly store: DexieTimeMachineStore;
  readonly index = new CheckpointIndex();
  readonly recorder: ReceiptRecorder;
  guard: GuardedLedger;
  ledger!: PreparedLedger;
  replayer!: Replayer;
  fork!: Fork;
  private seen = -1;
  private listeners = new Set<() => void>();
  providers: () => ChatProvider[] = () => [];

  private constructor(readonly field: Runtime) {
    this.store = new DexieTimeMachineStore(`gr-timemachine-${field.meta.ws}`);
    this.guard = guardLedger(field.kernel);
    this.recorder = new ReceiptRecorder(this.guard.view, this.store);
  }

  static async open(field: Runtime): Promise<TimeMachineApp> {
    const app = new TimeMachineApp(field);
    for (const c of await app.store.loadCheckpoints()) app.index.restore(c);
    await app.refresh();
    field.kernel.subscribe(() => void app.refresh().catch(() => undefined));
    return app;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Re-read the ledger (read-only) when it has changed, and record receipt times for new events. */
  async refresh(force = false): Promise<void> {
    const n = this.field.kernel.status().events;
    if (!force && n === this.seen) return;
    this.seen = n;
    await this.recorder.observe();
    this.ledger = prepare(this.guard.view, {
      registry: replayRegistry(),
      receipts: this.recorder.receipts(),
    });
    this.replayer = new Replayer(this.ledger, {
      projectors: replayProjectors(),
      checkpointEvery: CHECKPOINT_EVERY,
      index: this.index,
    });
    this.fork = new Fork(this.replayer, replayRegistry(), this.field.meta.ws);
    for (const fn of this.listeners) fn();
  }

  /** Persist checkpoints produced by recent folds (write-behind). */
  async flushCheckpoints(): Promise<void> {
    const fresh = this.index.drainNew();
    if (fresh.length) await this.store.putCheckpoints(fresh);
  }

  /** Reads of the ledger that went through the guard, and any refused write. For the verification panel. */
  guardReport(): { reads: number; violations: string[] } {
    return { reads: this.guard.calls.length, violations: [...this.guard.violations] };
  }

  // ---------------------------------------------------------------- views

  stats(r: ResolvedCut): CutStats {
    let skew = 0;
    let late = 0;
    let inversion = 0;
    for (const e of r.events) {
      const f = flagsOf(this.ledger, e);
      if (f.skew) skew++;
      if (f.late) late++;
      if (f.inversion) inversion++;
    }
    return { events: r.events.length, suspect: r.suspectInCut.length, skew, late, inversion };
  }

  twinClock(r: ResolvedCut): number {
    return twinClockAt(
      r.events.map((e) => ({
        occurredSource: e.occurredSource,
        occurredAt: e.occurredAt,
        type: e.event.header.type,
      })),
    );
  }

  twinAt(
    cut: Cut | ResolvedCut,
    suspect: SuspectPolicy = "exclude",
  ): { view: TwinLensView; clock: number } {
    const r = "foldable" in cut ? cut : this.replayer.resolve(cut, suspect);
    const clock = this.twinClock(r);
    return { view: twinLens(clock).evaluate(this.replayer.stateAt(r)), clock };
  }

  // ---------------------------------------------------------------- scenarios

  runScenario(def: ScenarioDefinition): ScenarioResult<TwinLensView> {
    const r = this.replayer.resolve(def.base, def.suspect ?? "exclude");
    return this.fork.run(def, twinLens(this.twinClock(r)));
  }

  alternatives(
    base: Cut,
    suspect: SuspectPolicy = "exclude",
  ): { defs: ScenarioDefinition[]; comparison: AlternativesComparison } {
    const r = this.replayer.resolve(base, suspect);
    const clock = this.twinClock(r);
    const view = twinLens(clock).evaluate(this.replayer.stateAt(r));
    const defs = recoveryAlternatives(view, base, clock + 60_000).map((d) => ({ ...d, suspect }));
    return { defs, comparison: compareAlternatives(this.fork, twinLens(clock), defs) };
  }

  // ---------------------------------------------------------------- assistant

  async investigate(
    cut: Cut,
    question: string,
    scope: { assetId: string | null; incidentId: string | null },
    suspect: SuspectPolicy = "exclude",
  ): Promise<InvestigationReport> {
    const r = this.replayer.resolve(cut, suspect);
    const state = this.replayer.stateAt(r);
    const port = historicalDataPort({ state, events: r.events, twinClock: this.twinClock(r) });
    return investigate(
      { question, ...scope, asOf: cut, stats: this.stats(r) },
      { port, provider: this.providers()[0] ?? null },
    );
  }

  interpret(
    result: Extract<ScenarioResult<TwinLensView>, { ok: true }>,
  ): Promise<InterpretationReport> {
    return interpretScenario(result, { provider: this.providers()[0] ?? null });
  }

  // ---------------------------------------------------------------- records

  async snapshot(
    name: string,
    note: string,
    cut: Cut,
    suspect: SuspectPolicy,
  ): Promise<SnapshotRecord> {
    const snap = createSnapshot(this.replayer, {
      id: `snap-${crypto.randomUUID().slice(0, 12)}`,
      name,
      note,
      cut,
      suspect,
      at: Date.now(),
    });
    await this.store.putSnapshot(snap);
    return snap;
  }

  async saveWorkspace(w: InvestigationWorkspace): Promise<void> {
    await this.store.putWorkspace(w);
  }

  /** Explicit, human-triggered record of a session (metadata only). Replay itself never writes. */
  async recordSession(
    mode: SessionMode,
    cut: Cut,
    overridesHash: string | null,
    simulated: boolean,
  ): Promise<string> {
    return recordSession(this.field.kernel, {
      sessionId: `sess-${crypto.randomUUID().slice(0, 12)}`,
      mode,
      cut,
      overridesHash,
      simulated,
    });
  }
}

const apps = new Map<string, Promise<TimeMachineApp>>();
export function openTimeMachine(field: Runtime): Promise<TimeMachineApp> {
  let a = apps.get(field.meta.ws);
  if (!a) {
    a = TimeMachineApp.open(field);
    apps.set(field.meta.ws, a);
  }
  return a;
}
