/**
 * In-memory persistence with the same contract as the Dexie adapter. Used by property tests and as the
 * reference for the persistence contract suite. Commits are atomic by construction (copy, then swap).
 */
import type { CanonicalValue } from "../codec";
import type { SignedEvent } from "../envelope";
import type { Row } from "../projection";
import {
  assertOwnership,
  storeOwners,
  type CommitBatch,
  type DocChangeRecord,
  type EquivocationRecord,
  type LoadedState,
  type PendingRecord,
  type Persistence,
  type PersistedSnapshot,
  type QuarantineRecord,
  type Reservation,
  type StoreSpec,
} from "./port";

interface Data {
  events: Map<string, SignedEvent>;
  pending: Map<string, PendingRecord>;
  quarantine: Map<string, QuarantineRecord>;
  equivocations: Map<string, EquivocationRecord>;
  reservations: Map<string, Reservation>;
  unsynced: Set<string>;
  snapshot: PersistedSnapshot | null;
  meta: Map<string, CanonicalValue>;
  docChanges: Map<string, DocChangeRecord>;
  rows: Map<string, Map<string, Row>>;
}

export class MemoryPersistence implements Persistence {
  private data: Data = {
    events: new Map(),
    pending: new Map(),
    quarantine: new Map(),
    equivocations: new Map(),
    reservations: new Map(),
    unsynced: new Set(),
    snapshot: null,
    meta: new Map(),
    docChanges: new Map(),
    rows: new Map(),
  };
  private owners = new Map<string, string>();
  /** Test hook: throw before applying the n-th commit from now (simulated crash or quota error). */
  failNextCommit = 0;
  commits = 0;

  configure(stores: ReadonlyMap<string, StoreSpec>): Promise<void> {
    this.owners = storeOwners(stores);
    for (const [table] of stores)
      if (!this.data.rows.has(table)) this.data.rows.set(table, new Map());
    return Promise.resolve();
  }

  load(): Promise<LoadedState> {
    const d = this.data;
    return Promise.resolve(
      structuredClone({
        events: [...d.events.values()],
        pending: [...d.pending.values()],
        quarantine: [...d.quarantine.values()],
        equivocations: [...d.equivocations.values()],
        reservations: [...d.reservations.values()],
        unsynced: [...d.unsynced],
        snapshot: d.snapshot,
        meta: Object.fromEntries(d.meta),
        docChanges: [...d.docChanges.values()],
      }),
    );
  }

  commit(batch: CommitBatch): Promise<void> {
    try {
      this.apply(batch);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** Everything that can make a commit fail, without applying it (used by durable wrappers). */
  check(batch: CommitBatch): void {
    assertOwnership(batch, this.owners);
    for (const e of batch.events) {
      if (this.data.events.has(e.id))
        throw new Error(`ledger is append-only: ${e.id} already stored`);
    }
  }

  private apply(batch: CommitBatch): void {
    if (this.failNextCommit > 0) {
      this.failNextCommit--;
      if (this.failNextCommit === 0) throw new Error("simulated crash during commit");
    }
    // Validate everything that can fail first, then apply in place: no partial application is possible.
    this.check(batch);
    const b = structuredClone(batch);
    const next = this.data;
    for (const e of b.events) next.events.set(e.id, e);
    for (const id of b.pendingDelete) next.pending.delete(id);
    for (const p of b.pendingPut) next.pending.set(p.id, p);
    for (const q of b.quarantinePut) next.quarantine.set(q.key, q);
    for (const q of b.equivocationPut) next.equivocations.set(q.key, q);
    for (const id of b.reservationDelete) next.reservations.delete(id);
    for (const r of b.reservationPut) next.reservations.set(r.id, r);
    for (const id of b.unsyncedDelete) next.unsynced.delete(id);
    for (const id of b.unsyncedPut) next.unsynced.add(id);
    for (const c of b.docChanges) next.docChanges.set(c.key, c);
    for (const [k, v] of Object.entries(b.meta)) next.meta.set(k, v);
    if (b.snapshot) next.snapshot = b.snapshot;
    for (const change of b.rows) {
      const table = change.replace
        ? new Map<string, Row>()
        : (next.rows.get(change.table) ?? new Map<string, Row>());
      for (const id of change.delete) table.delete(id);
      for (const row of change.put) table.set(row.id, row);
      next.rows.set(change.table, table);
    }
    this.commits++;
  }

  query(table: string, index: string, value: string | number): Promise<Row[]> {
    const rows = [...(this.data.rows.get(table)?.values() ?? [])].filter((r) => r[index] === value);
    return Promise.resolve(rows.sort((a, b) => (a.id < b.id ? -1 : 1)));
  }

  count(table: string): Promise<number> {
    return Promise.resolve(this.data.rows.get(table)?.size ?? 0);
  }

  /** Test helper: raw stored rows. */
  rows(table: string): Row[] {
    return [...(this.data.rows.get(table)?.values() ?? [])];
  }

  /** Test helper: corrupt stored state to exercise recovery. */
  tamper(
    fn: (data: {
      events: Map<string, SignedEvent>;
      snapshot: PersistedSnapshot | null;
      meta: Map<string, CanonicalValue>;
    }) => void,
  ): void {
    fn(this.data);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
