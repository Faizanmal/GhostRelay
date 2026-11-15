/**
 * IndexedDB persistence through Dexie.js (ADR 0021 §2, §10).
 *
 * One Dexie `rw` transaction per CommitBatch spanning every store it touches, so a commit is atomic.
 * Nothing inside the transaction awaits non-IndexedDB work (Dexie would auto-commit), which is why the
 * kernel signs and verifies before calling commit.
 *
 * Schema migrations: bump `SCHEMA_VERSION` whenever a store or index changes and add an upgrade step in
 * `defineSchema`. Read models are derived, so their stores are recreated and rebuilt rather than migrated.
 */
import { Dexie, type Table } from "dexie";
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

export const SCHEMA_VERSION = 1;

/** Ledger stores: owned by the kernel. Events are indexed for chain lookups and order. */
const KERNEL_SCHEMA: Record<string, string> = {
  events:
    "id, [header.dev+header.seq], header.lamport, header.type, [header.agg.type+header.agg.id]",
  pending: "id",
  quarantine: "key, reason",
  equivocations: "key, dev",
  reservations: "id",
  unsynced: "id",
  snapshots: "name",
  meta: "key",
  doc_changes: "key, docId",
};

interface MetaRow {
  key: string;
  value: CanonicalValue;
}

export interface DexieOptions {
  /** IndexedDB factory; defaults to the global one. Tests pass fake-indexeddb. */
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

export class DexiePersistence implements Persistence {
  readonly db: Dexie;
  private owners = new Map<string, string>();
  private projectionStores: string[] = [];

  constructor(name: string, options: DexieOptions = {}) {
    this.db = new Dexie(name, {
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    });
  }

  async configure(stores: ReadonlyMap<string, StoreSpec>): Promise<void> {
    this.owners = storeOwners(stores);
    this.projectionStores = [...stores.keys()];
    const schema: Record<string, string> = { ...KERNEL_SCHEMA };
    for (const [table, spec] of stores) schema[table] = ["id", ...spec.indexes].join(", ");
    this.db.version(SCHEMA_VERSION).stores(schema);
    await this.db.open();
  }

  private t<T>(name: string): Table<T, string> {
    return this.db.table<T, string>(name);
  }

  async load(): Promise<LoadedState> {
    return this.db.transaction("r", this.db.tables, async () => {
      const [
        events,
        pending,
        quarantine,
        equivocations,
        reservations,
        unsynced,
        snapshots,
        meta,
        docChanges,
      ] = await Promise.all([
        this.t<SignedEvent>("events").toArray(),
        this.t<PendingRecord>("pending").toArray(),
        this.t<QuarantineRecord>("quarantine").toArray(),
        this.t<EquivocationRecord>("equivocations").toArray(),
        this.t<Reservation>("reservations").toArray(),
        this.t<{ id: string }>("unsynced").toArray(),
        this.t<PersistedSnapshot>("snapshots").toArray(),
        this.t<MetaRow>("meta").toArray(),
        this.t<DocChangeRecord>("doc_changes").toArray(),
      ]);
      return {
        events,
        pending,
        quarantine,
        equivocations,
        reservations,
        unsynced: unsynced.map((u) => u.id),
        snapshot: snapshots.find((s) => s.name === "latest") ?? null,
        meta: Object.fromEntries(meta.map((m) => [m.key, m.value])),
        docChanges,
      };
    });
  }

  async commit(batch: CommitBatch): Promise<void> {
    assertOwnership(batch, this.owners);
    const touched = new Set<string>(["meta"]);
    if (batch.events.length) touched.add("events");
    if (batch.pendingPut.length || batch.pendingDelete.length) touched.add("pending");
    if (batch.quarantinePut.length) touched.add("quarantine");
    if (batch.equivocationPut.length) touched.add("equivocations");
    if (batch.reservationPut.length || batch.reservationDelete.length) touched.add("reservations");
    if (batch.unsyncedPut.length || batch.unsyncedDelete.length) touched.add("unsynced");
    if (batch.snapshot) touched.add("snapshots");
    if (batch.docChanges.length) touched.add("doc_changes");
    for (const change of batch.rows) touched.add(change.table);
    await this.db.transaction(
      "rw",
      [...touched].map((n) => this.db.table(n)),
      async () => {
        // bulkAdd rejects existing keys, which aborts the whole transaction: the ledger is append-only.
        if (batch.events.length) await this.t<SignedEvent>("events").bulkAdd(batch.events);
        if (batch.pendingDelete.length) await this.t("pending").bulkDelete(batch.pendingDelete);
        if (batch.pendingPut.length)
          await this.t<PendingRecord>("pending").bulkPut(batch.pendingPut);
        if (batch.quarantinePut.length)
          await this.t<QuarantineRecord>("quarantine").bulkPut(batch.quarantinePut);
        if (batch.equivocationPut.length)
          await this.t<EquivocationRecord>("equivocations").bulkPut(batch.equivocationPut);
        if (batch.reservationDelete.length)
          await this.t("reservations").bulkDelete(batch.reservationDelete);
        if (batch.reservationPut.length)
          await this.t<Reservation>("reservations").bulkPut(batch.reservationPut);
        if (batch.unsyncedDelete.length) await this.t("unsynced").bulkDelete(batch.unsyncedDelete);
        if (batch.unsyncedPut.length)
          await this.t<{ id: string }>("unsynced").bulkPut(batch.unsyncedPut.map((id) => ({ id })));
        if (batch.snapshot) await this.t<PersistedSnapshot>("snapshots").put(batch.snapshot);
        if (batch.docChanges.length)
          await this.t<DocChangeRecord>("doc_changes").bulkPut(batch.docChanges);
        const meta = Object.entries(batch.meta).map(([key, value]) => ({ key, value }));
        if (meta.length) await this.t<MetaRow>("meta").bulkPut(meta);
        for (const change of batch.rows) {
          const table = this.t<Row>(change.table);
          if (change.replace) await table.clear();
          if (change.delete.length) await table.bulkDelete(change.delete);
          if (change.put.length) await table.bulkPut(change.put);
        }
      },
    );
  }

  async query(table: string, index: string, value: string | number): Promise<Row[]> {
    if (!this.projectionStores.includes(table)) throw new Error(`not a read-model store: ${table}`);
    const t = this.t<Row>(table);
    if (index === "id") {
      const row = await t.get(String(value));
      return row ? [row] : [];
    }
    // IndexedDB orders index entries with equal keys by primary key, so results are already sorted by id
    // and Dexie can use getAll instead of a cursor walk.
    return t.where(index).equals(value).toArray();
  }

  count(table: string): Promise<number> {
    return this.t(table).count();
  }

  close(): Promise<void> {
    this.db.close();
    return Promise.resolve();
  }
}
