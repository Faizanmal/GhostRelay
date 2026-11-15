/**
 * Projection engine (ADR 0021 §7): pure folds over lin(valid, known events), snapshots, rewinds.
 *
 * Rows are immutable (deep-frozen on write), so a snapshot is a shallow copy of each table map and a
 * rewind restores those maps. Read-model diffs after a rewind compare row references.
 */
import {
  canonicalJson,
  concatBytes,
  fromHex,
  sha256Bytes,
  sha256Hex,
  toHex,
  type CanonicalValue,
} from "./codec";
import { compareLin, type EventHeader, type EventHeaderRef, type Payload } from "./envelope";
import { inClosure, type CausalRef, type VectorClock } from "./authority";

export type Row = { readonly id: string } & Readonly<Record<string, CanonicalValue>>;

export interface ProjectedEvent {
  id: string;
  header: EventHeader;
  /** Payload upcast to the current schema version. */
  payload: Payload;
  /** Vector clock including the event itself. */
  vc: VectorClock;
}

export interface ProjectionContext {
  get(table: string, id: string): Row | undefined;
  put(table: string, row: Row): void;
  delete(table: string, id: string): void;
  /** True if the referenced event is in the causal past of the event being applied. */
  sees(ref: CausalRef): boolean;
}

export interface Projector {
  readonly name: string;
  readonly version: number;
  /** Stores this projector owns exclusively (storage ownership, ADR 0021 §10). */
  readonly tables: readonly string[];
  /** Secondary indexes per owned store, used for local queries. */
  readonly indexes?: Readonly<Record<string, readonly string[]>>;
  readonly handles: readonly string[];
  apply(event: ProjectedEvent, ctx: ProjectionContext): void;
}

type Tables = Map<string, Map<string, Row>>;

interface Snapshot {
  position: number;
  digest: string;
  tables: Tables;
}

export interface RowChange {
  table: string;
  owner: string;
  put: Row[];
  delete: string[];
}

const GENESIS_DIGEST = "0".repeat(64);

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

export class ProjectionEngine {
  /** Linearized events currently included in the fold. */
  private lin: ProjectedEvent[] = [];
  private position = 0;
  private digest = GENESIS_DIGEST;
  private tables: Tables = new Map();
  private snapshots: Snapshot[] = [];
  private readonly ownerOf = new Map<string, string>();
  private readonly byType = new Map<string, Projector[]>();
  /** Rows changed since the last drain, for the read-model commit. */
  private dirty = new Map<string, Set<string>>();
  private failed: { projector: string; event: string; error: string } | null = null;
  rewinds = 0;

  constructor(
    readonly projectors: readonly Projector[],
    readonly snapshotEvery = 500,
    readonly keepSnapshots = 16,
  ) {
    for (const p of projectors) {
      for (const table of p.tables) {
        const existing = this.ownerOf.get(table);
        if (existing)
          throw new Error(
            `store ${table} is owned by ${existing}, cannot also belong to ${p.name}`,
          );
        this.ownerOf.set(table, `projection.${p.name}`);
        this.tables.set(table, new Map());
      }
      for (const type of p.handles) this.byType.set(type, [...(this.byType.get(type) ?? []), p]);
    }
    this.snapshots.push(this.capture());
  }

  owners(): ReadonlyMap<string, string> {
    return this.ownerOf;
  }

  storeSpecs(): Map<string, { owner: string; indexes: readonly string[] }> {
    const out = new Map<string, { owner: string; indexes: readonly string[] }>();
    for (const p of this.projectors) {
      for (const table of p.tables)
        out.set(table, { owner: `projection.${p.name}`, indexes: p.indexes?.[table] ?? [] });
    }
    return out;
  }

  /** Identity of the projector set; a change forces a full rebuild of read models (projection migration). */
  signature(): string {
    return this.projectors.map((p) => `${p.name}@${String(p.version)}`).join(",");
  }

  get size(): number {
    return this.lin.length;
  }

  get failure(): typeof this.failed {
    return this.failed;
  }

  /** Current rolling digest over applied event ids, with its position. */
  cursor(): { position: number; digest: string } {
    return { position: this.position, digest: this.digest };
  }

  /**
   * Add newly included events and drop newly excluded ones (by id). Applies incrementally when every change
   * sorts after the current end; otherwise rewinds to the latest snapshot before the earliest change.
   */
  update(added: readonly ProjectedEvent[], removed: ReadonlySet<string>): void {
    if (added.length === 0 && removed.size === 0) return;
    const sorted = [...added].sort((a, b) => compareLin(ref(a), ref(b)));
    const last = this.lin.at(-1);
    const appendOnly =
      removed.size === 0 &&
      (!last || (sorted[0] !== undefined && compareLin(ref(last), ref(sorted[0])) < 0));
    if (appendOnly) {
      for (const e of sorted) {
        this.lin.push(e);
        this.applyNext();
      }
      return;
    }
    // Earliest affected linearization index in the new order.
    const merged = this.lin.filter((e) => !removed.has(e.id));
    let earliest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.lin.length; i++) {
      if (removed.has(this.lin[i]?.id ?? "")) {
        earliest = i;
        break;
      }
    }
    for (const e of sorted) {
      const at = insertionIndex(merged, e);
      merged.splice(at, 0, e);
      earliest = Math.min(earliest, at);
    }
    this.lin = merged;
    this.rewindTo(earliest);
  }

  /** Full rebuild from the empty state (P-REPL-1). */
  rebuild(): void {
    this.rewindTo(0, true);
  }

  private rewindTo(index: number, full = false): void {
    this.rewinds++;
    const before = this.tables;
    this.snapshots = this.snapshots.filter((s) => s.position <= index);
    const snap = full ? this.snapshots[0] : this.snapshots.at(-1);
    if (!snap) throw new Error("projection engine lost its genesis snapshot");
    if (full) this.snapshots = [snap];
    this.restore(snap);
    while (this.position < this.lin.length) this.applyNext();
    this.markDiff(before, this.tables);
  }

  private applyNext(): void {
    const event = this.lin[this.position];
    if (!event) return;
    if (!this.failed) {
      for (const p of this.byType.get(event.header.type) ?? []) {
        try {
          p.apply(event, this.context(p, event));
        } catch (error) {
          // Fail-stop for the projector set: never skip an event silently (ghost-kernel design).
          this.failed = { projector: p.name, event: event.id, error: (error as Error).message };
        }
      }
    }
    this.position++;
    this.digest = sha256Hex(concatBytes(fromHex(this.digest), fromHex(event.id)));
    if (this.position % this.snapshotEvery === 0) {
      this.snapshots.push(this.capture());
      if (this.snapshots.length > this.keepSnapshots) this.snapshots.splice(1, 1); // keep genesis
    }
  }

  private context(p: Projector, event: ProjectedEvent): ProjectionContext {
    const own = (table: string) => {
      if (!p.tables.includes(table))
        throw new Error(`projector ${p.name} does not own store ${table}`);
      const map = this.tables.get(table);
      if (!map) throw new Error(`unknown store ${table}`);
      return map;
    };
    return {
      get: (table, id) => this.tables.get(table)?.get(id),
      put: (table, row) => {
        own(table).set(row.id, deepFreeze(row));
        this.touch(table, row.id);
      },
      delete: (table, id) => {
        own(table).delete(id);
        this.touch(table, id);
      },
      sees: (r) =>
        inClosure(event.vc, r) && !(r.dev === event.header.dev && r.seq === event.header.seq),
    };
  }

  private touch(table: string, id: string): void {
    const set = this.dirty.get(table) ?? new Set<string>();
    set.add(id);
    this.dirty.set(table, set);
  }

  private markDiff(before: Tables, after: Tables): void {
    for (const [table, next] of after) {
      const prev = before.get(table) ?? new Map<string, Row>();
      for (const [id, row] of next) if (prev.get(id) !== row) this.touch(table, id);
      for (const id of prev.keys()) if (!next.has(id)) this.touch(table, id);
    }
  }

  private capture(): Snapshot {
    return {
      position: this.position,
      digest: this.digest,
      tables: new Map([...this.tables].map(([t, m]) => [t, new Map(m)])),
    };
  }

  private restore(s: Snapshot): void {
    this.position = s.position;
    this.digest = s.digest;
    this.tables = new Map([...s.tables].map(([t, m]) => [t, new Map(m)]));
    this.failed = null;
  }

  /** Changed rows since the last call, grouped by store, for an atomic commit. */
  drain(): RowChange[] {
    const out: RowChange[] = [];
    for (const [table, ids] of this.dirty) {
      const map = this.tables.get(table) ?? new Map<string, Row>();
      const change: RowChange = {
        table,
        owner: this.ownerOf.get(table) ?? "?",
        put: [],
        delete: [],
      };
      for (const id of [...ids].sort()) {
        const row = map.get(id);
        if (row) change.put.push(row);
        else change.delete.push(id);
      }
      out.push(change);
    }
    this.dirty = new Map();
    return out;
  }

  /** Everything, for a full read-model rewrite during recovery. */
  allRows(): RowChange[] {
    return [...this.tables].map(([table, map]) => ({
      table,
      owner: this.ownerOf.get(table) ?? "?",
      put: [...map.values()],
      delete: [],
      replace: true,
    }));
  }

  row(table: string, id: string): Row | undefined {
    return this.tables.get(table)?.get(id);
  }

  rows(table: string): Row[] {
    return [...(this.tables.get(table)?.values() ?? [])];
  }

  /** Canonical serialization of all read models; H(proj) in the correctness properties. */
  serialize(): string {
    const out: Record<string, Record<string, CanonicalValue>> = {};
    for (const [table, map] of this.tables) {
      const rows: Record<string, CanonicalValue> = {};
      for (const [id, row] of map) rows[id] = row;
      out[table] = rows;
    }
    return canonicalJson(out);
  }

  stateHash(): string {
    return toHex(sha256Bytes(new TextEncoder().encode(this.serialize())));
  }

  /** Position of the latest in-memory snapshot (cheap; lets callers skip serialization). */
  latestSnapshotPosition(): number {
    return this.snapshots.at(-1)?.position ?? 0;
  }

  /** Latest snapshot worth persisting (position > 0), serialized with its integrity hash. O(state). */
  latestSnapshot(): { position: number; digest: string; state: string; stateHash: string } | null {
    const s = this.snapshots.at(-1);
    if (!s || s.position === 0) return null;
    const out: Record<string, Record<string, CanonicalValue>> = {};
    for (const [table, map] of s.tables) {
      const rows: Record<string, CanonicalValue> = {};
      for (const [id, row] of map) rows[id] = row;
      out[table] = rows;
    }
    const state = canonicalJson(out);
    return {
      position: s.position,
      digest: s.digest,
      state,
      stateHash: sha256Hex(new TextEncoder().encode(state)),
    };
  }

  /**
   * Startup: replace the fold with `lin`, seeding from a persisted snapshot when its prefix digest matches
   * (P-REPL-3). Returns whether the snapshot was used.
   */
  load(
    lin: readonly ProjectedEvent[],
    snapshot: { position: number; digest: string; state: string; stateHash: string } | null,
  ): boolean {
    this.lin = [...lin];
    const genesis = this.snapshots[0];
    if (!genesis) throw new Error("projection engine lost its genesis snapshot");
    this.snapshots = [genesis];
    this.restore(genesis);
    let used = false;
    if (
      snapshot &&
      snapshot.position <= this.lin.length &&
      sha256Hex(new TextEncoder().encode(snapshot.state)) === snapshot.stateHash
    ) {
      let digest = GENESIS_DIGEST;
      for (let i = 0; i < snapshot.position; i++) {
        digest = sha256Hex(concatBytes(fromHex(digest), fromHex(this.lin[i]?.id ?? "")));
      }
      if (digest === snapshot.digest) {
        const parsed = JSON.parse(snapshot.state) as Record<string, Record<string, Row>>;
        const tables: Tables = new Map();
        for (const [table] of this.tables) {
          tables.set(
            table,
            new Map(Object.entries(parsed[table] ?? {}).map(([id, row]) => [id, deepFreeze(row)])),
          );
        }
        const s: Snapshot = { position: snapshot.position, digest, tables };
        this.snapshots.push(s);
        this.restore(s);
        used = true;
      }
    }
    while (this.position < this.lin.length) this.applyNext();
    this.dirty = new Map();
    return used;
  }
}

function ref(e: ProjectedEvent): EventHeaderRef {
  return { id: e.id, lamport: e.header.lamport, dev: e.header.dev };
}

function insertionIndex(list: readonly ProjectedEvent[], e: ProjectedEvent): number {
  let lo = 0;
  let hi = list.length;
  const key = ref(e);
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = list[mid];
    if (item && compareLin(ref(item), key) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
