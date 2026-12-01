/**
 * Reconstruction: fold the deterministic projectors over a cut, starting from the nearest checkpoint.
 * Read-only: engines are in memory, no persistence is attached, rows are deep-frozen by the engine, and no
 * effect executor is reachable from this module (P-REPL-2).
 */
import {
  ProjectionEngine,
  canonicalJson,
  sha256Hex,
  type CanonicalValue,
  type EventRegistry,
  type ProjectedEvent,
  type Projector,
  type Row,
} from "@ghostrelay/kernel/core";
import { CheckpointIndex, rollingDigests, type Checkpoint } from "./checkpoints";
import {
  foldableOf,
  resolveCut,
  type Cut,
  type CutSemantics,
  type ResolvedCut,
  type SuspectPolicy,
} from "./cut";
import type { PreparedLedger } from "./ledger";

export const DEFAULT_CHECKPOINT_EVERY = 256;

export function isResolved(c: Cut | ResolvedCut): c is ResolvedCut {
  return "foldable" in c;
}

export interface ReplayConfig {
  projectors: readonly Projector[];
  registry?: EventRegistry;
  checkpointEvery?: number;
  index?: CheckpointIndex;
}

export interface StateMeta {
  cut: Cut;
  semantics: CutSemantics;
  suspect: SuspectPolicy;
  /** Timeline events in the cut. */
  eventCount: number;
  /** Events actually folded (projectable and, by default, VALID). */
  foldedCount: number;
  suspectInCut: readonly string[];
  /** Position of the checkpoint the fold started from, or null for a fold from empty. */
  usedCheckpoint: number | null;
  /** Events folded in this call after the checkpoint. */
  foldedEvents: number;
  failure: { projector: string; event: string; error: string } | null;
  projectorSignature: string;
}

/** Row source compatible with the TwinForge `RowSource` and the kernel's read accessors. */
export interface RowReader {
  rows(table: string): Row[];
  get(table: string, id: string): Row | undefined;
}

/** A detached, immutable projection. `simulated` is true only for scenario results. */
export class HistoricalState implements RowReader {
  private hash: string | null = null;
  private index = new Map<string, Map<string, Row>>();
  constructor(
    private readonly tables: ReadonlyMap<string, readonly Row[]>,
    readonly meta: StateMeta,
    readonly simulated = false,
  ) {}

  tableNames(): string[] {
    return [...this.tables.keys()].sort();
  }

  rows(table: string): Row[] {
    return [...(this.tables.get(table) ?? [])];
  }

  get(table: string, id: string): Row | undefined {
    let m = this.index.get(table);
    if (!m) {
      m = new Map((this.tables.get(table) ?? []).map((r) => [r.id, r]));
      this.index.set(table, m);
    }
    return m.get(id);
  }

  /** Same serialization as `ProjectionEngine.serialize`, so hashes compare with the live kernel's `stateHash`. */
  serialize(): string {
    const out: Record<string, Record<string, CanonicalValue>> = {};
    for (const [table, rows] of this.tables) {
      const m: Record<string, CanonicalValue> = {};
      for (const r of rows) m[r.id] = r;
      out[table] = m;
    }
    return canonicalJson(out);
  }

  stateHash(): string {
    this.hash ??= sha256Hex(new TextEncoder().encode(this.serialize()));
    return this.hash;
  }
}

export interface ReplayStats {
  folds: number;
  checkpointHits: number;
  checkpointRejected: number;
  deposited: number;
}

export interface FoldOptions {
  suspect?: SuspectPolicy;
  /** Start from a checkpoint when one matches. Default true. */
  useCheckpoints?: boolean;
  /** Store checkpoints produced while folding. Default true. */
  deposit?: boolean;
}

interface Fold {
  engine: ProjectionEngine;
  usedCheckpoint: number | null;
  foldedEvents: number;
}

export function projectorSignature(projectors: readonly Projector[]): string {
  return projectors.map((p) => `${p.name}@${String(p.version)}`).join(",");
}

export class Replayer {
  readonly index: CheckpointIndex;
  readonly every: number;
  readonly signature: string;
  readonly stats: ReplayStats = {
    folds: 0,
    checkpointHits: 0,
    checkpointRejected: 0,
    deposited: 0,
  };
  private readonly heads = new Map<SuspectPolicy, { digests: string[] }>();
  private readonly tableNames: string[];

  constructor(
    readonly ledger: PreparedLedger,
    readonly config: ReplayConfig,
  ) {
    this.every = config.checkpointEvery ?? DEFAULT_CHECKPOINT_EVERY;
    if (!Number.isSafeInteger(this.every) || this.every < 1)
      throw new Error("checkpointEvery must be a positive integer");
    this.index = config.index ?? new CheckpointIndex();
    this.signature = projectorSignature(config.projectors);
    this.tableNames = config.projectors.flatMap((p) => [...p.tables]).sort();
  }

  resolve(cut: Cut, suspect: SuspectPolicy = "exclude"): ResolvedCut {
    return resolveCut(this.ledger, cut, suspect);
  }

  /** Rolling digests of the foldable events of the whole ledger (cached per policy). */
  private headDigests(suspect: SuspectPolicy): string[] {
    let h = this.heads.get(suspect);
    if (!h) {
      h = {
        digests: rollingDigests(
          this.ledger.events.filter((e) => foldableOf(e, suspect)).map((e) => e.id),
        ),
      };
      this.heads.set(suspect, h);
    }
    return h.digests;
  }

  /** Fold a resolved cut into a fresh in-memory engine. */
  foldEngine(r: ResolvedCut, o: FoldOptions = {}): Fold {
    const useCheckpoints = o.useCheckpoints ?? true;
    const deposit = o.deposit ?? true;
    const events: readonly ProjectedEvent[] = r.projected;
    const n = events.length;
    const every = this.every;
    const engine = new ProjectionEngine(this.config.projectors, every, 2);
    this.stats.folds++;
    let digests: string[] | null = null;
    if (useCheckpoints || deposit)
      digests =
        r.headPrefix !== null
          ? this.headDigests(r.suspect)
          : rollingDigests(events.map((e) => e.id));
    // `loaded` events are already in the engine: from the checkpoint, or folded from empty if it was rejected.
    let loaded = 0;
    let used = false;
    if (useCheckpoints && digests) {
      for (let p = Math.floor(n / every) * every; p >= every; p -= every) {
        const c = this.index.find(this.signature, digests[p] ?? "", p);
        if (!c) continue;
        used = engine.load(events.slice(0, p), c);
        loaded = p;
        if (used) {
          this.stats.checkpointHits++;
        } else {
          // Failed verification (tampered, or from another history): never trust it again.
          this.index.reject(c);
          this.stats.checkpointRejected++;
        }
        break;
      }
    }
    const foldedFrom = used ? loaded : 0;
    for (let i = loaded; i < n; i += every) {
      const chunk = events.slice(i, Math.min(n, i + every));
      engine.update(chunk, new Set());
      const pos = i + chunk.length;
      if (
        deposit &&
        digests &&
        chunk.length === every &&
        !this.index.has(this.signature, digests[pos] ?? "")
      ) {
        const s = engine.latestSnapshot();
        if (s?.position === pos) {
          const ck: Checkpoint = { ...s, signature: this.signature };
          this.index.add(ck);
          this.stats.deposited++;
        }
      }
    }
    return { engine, usedCheckpoint: used ? loaded : null, foldedEvents: n - foldedFrom };
  }

  /** Detach the engine's tables into an immutable state. */
  capture(fold: Fold, r: ResolvedCut, simulated = false): HistoricalState {
    const tables = new Map<string, readonly Row[]>();
    for (const t of this.tableNames) tables.set(t, fold.engine.rows(t));
    const meta: StateMeta = {
      cut: r.cut,
      semantics: r.semantics,
      suspect: r.suspect,
      eventCount: r.events.length,
      foldedCount: r.projected.length,
      suspectInCut: r.suspectInCut,
      usedCheckpoint: fold.usedCheckpoint,
      foldedEvents: fold.foldedEvents,
      failure: fold.engine.failure,
      projectorSignature: this.signature,
    };
    return new HistoricalState(tables, meta, simulated);
  }

  stateAt(cut: Cut | ResolvedCut, o: FoldOptions = {}): HistoricalState {
    const r = isResolved(cut) ? cut : this.resolve(cut, o.suspect ?? "exclude");
    return this.capture(this.foldEngine(r, o), r);
  }

  /** Reference path: fold from empty with no checkpoints and no deposits. */
  stateFromScratch(cut: Cut | ResolvedCut, suspect: SuspectPolicy = "exclude"): HistoricalState {
    return this.stateAt(cut, { suspect, useCheckpoints: false, deposit: false });
  }

  /**
   * Compare the checkpoint-accelerated state with a fold from empty. Checkpoints are a local cache: a record
   * that fails its digest or hash check is dropped automatically, but one forged consistently with itself is
   * only caught by this comparison. Evidence-grade outputs (snapshots, diff artifacts) use the cold fold.
   */
  verify(
    cut: Cut | ResolvedCut,
    suspect: SuspectPolicy = "exclude",
  ): { ok: boolean; fast: string; scratch: string } {
    const fast = this.stateAt(cut, { suspect }).stateHash();
    const scratch = this.stateFromScratch(cut, suspect).stateHash();
    return { ok: fast === scratch, fast, scratch };
  }

  /** State of the whole ledger (every accepted event). */
  head(suspect: SuspectPolicy = "exclude"): HistoricalState {
    return this.stateAt({ kind: "position", k: this.ledger.events.length }, { suspect });
  }

  /** Build checkpoints across the whole ledger so later cuts start close to their target. */
  warm(suspect: SuspectPolicy = "exclude"): number {
    const before = this.stats.deposited;
    this.foldEngine(this.resolve({ kind: "position", k: this.ledger.events.length }, suspect), {
      useCheckpoints: false,
      deposit: true,
    });
    return this.stats.deposited - before;
  }
}

/**
 * Incremental stepper (requirements R3.2). Keeps one engine. Moving to a cut that extends the current one
 * appends the new events. Any other move (including every backward step) restarts from the nearest checkpoint,
 * so a step never folds more than one checkpoint interval plus the distance moved.
 */
export class Cursor {
  private engine: ProjectionEngine | null = null;
  private ids: readonly string[] = [];
  /** Moves that appended, and moves that restarted. */
  readonly moves = { appended: 0, restarted: 0 };

  constructor(private readonly replayer: Replayer) {}

  move(cut: Cut | ResolvedCut, suspect: SuspectPolicy = "exclude"): HistoricalState {
    const r = isResolved(cut) ? cut : this.replayer.resolve(cut, suspect);
    const target = r.projected;
    const cur = this.ids;
    let extends_ = this.engine !== null && target.length >= cur.length;
    if (extends_) {
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] !== target[i]?.id) {
          extends_ = false;
          break;
        }
      }
    }
    let foldedEvents: number;
    let usedCheckpoint: number | null = null;
    if (extends_ && this.engine) {
      this.engine.update(target.slice(cur.length), new Set());
      foldedEvents = target.length - cur.length;
      this.moves.appended++;
    } else {
      const fold = this.replayer.foldEngine(r);
      this.engine = fold.engine;
      foldedEvents = fold.foldedEvents;
      usedCheckpoint = fold.usedCheckpoint;
      this.moves.restarted++;
    }
    this.ids = target.map((e) => e.id);
    return this.replayer.capture({ engine: this.engine, usedCheckpoint, foldedEvents }, r);
  }
}
