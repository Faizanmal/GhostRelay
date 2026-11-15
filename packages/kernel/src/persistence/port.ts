/**
 * Persistence port (ADR 0021 §2). The kernel computes a CommitBatch in memory; adapters apply it atomically.
 * Store ownership is explicit and checked on every commit (§10).
 */
import type { CanonicalValue } from "../codec";
import type { EventHeader, Payload, SignedEvent } from "../envelope";
import type { Row, RowChange } from "../projection";

export const KERNEL_OWNER = "kernel.ledger";
export const DOCS_OWNER = "kernel.docs";

/** Stores owned by the kernel itself. Projection stores are owned by `projection.<name>`. */
export const KERNEL_STORES = [
  "events",
  "pending",
  "quarantine",
  "equivocations",
  "reservations",
  "unsynced",
  "snapshots",
  "meta",
] as const;
export const DOC_STORES = ["doc_changes"] as const;

export interface PendingRecord {
  id: string;
  event: SignedEvent;
  reason: "chain-gap" | "missing-dep";
  missing: string[];
  firstSeen: number;
}

export interface QuarantineRecord {
  key: string;
  reason: string;
  detail: string;
  raw: string;
  firstSeen: number;
}

export interface EquivocationRecord {
  key: string;
  dev: string;
  seq: number;
  kept: string;
  rejected: string;
  detectedAt: number;
}

export interface Reservation {
  id: string;
  header: EventHeader;
  payload: Payload;
  reservedAt: number;
}

export interface PersistedSnapshot {
  name: string;
  position: number;
  digest: string;
  state: string;
  stateHash: string;
}

export interface DocChangeRecord {
  key: string;
  docId: string;
  envelope: CanonicalValue;
  state: "applied" | "pending";
}

export interface CommitBatch {
  events: SignedEvent[];
  pendingPut: PendingRecord[];
  pendingDelete: string[];
  quarantinePut: QuarantineRecord[];
  equivocationPut: EquivocationRecord[];
  reservationPut: Reservation[];
  reservationDelete: string[];
  unsyncedPut: string[];
  unsyncedDelete: string[];
  rows: (RowChange & { replace?: boolean })[];
  snapshot: PersistedSnapshot | null;
  meta: Record<string, CanonicalValue>;
  docChanges: DocChangeRecord[];
}

export function emptyBatch(): CommitBatch {
  return {
    events: [],
    pendingPut: [],
    pendingDelete: [],
    quarantinePut: [],
    equivocationPut: [],
    reservationPut: [],
    reservationDelete: [],
    unsyncedPut: [],
    unsyncedDelete: [],
    rows: [],
    snapshot: null,
    meta: {},
    docChanges: [],
  };
}

export function batchIsEmpty(b: CommitBatch): boolean {
  return (
    b.events.length +
      b.pendingPut.length +
      b.pendingDelete.length +
      b.quarantinePut.length +
      b.equivocationPut.length +
      b.reservationPut.length +
      b.reservationDelete.length +
      b.unsyncedPut.length +
      b.unsyncedDelete.length +
      b.rows.length +
      b.docChanges.length +
      Object.keys(b.meta).length ===
      0 && b.snapshot === null
  );
}

export interface LoadedState {
  events: SignedEvent[];
  pending: PendingRecord[];
  quarantine: QuarantineRecord[];
  equivocations: EquivocationRecord[];
  reservations: Reservation[];
  unsynced: string[];
  snapshot: PersistedSnapshot | null;
  meta: Record<string, CanonicalValue>;
  docChanges: DocChangeRecord[];
}

export interface StoreSpec {
  owner: string;
  /** Secondary indexes for local queries. */
  indexes: readonly string[];
}

export interface Persistence {
  /** Declares projection stores, their owners and indexes. Called once before load. */
  configure(stores: ReadonlyMap<string, StoreSpec>): Promise<void>;
  load(): Promise<LoadedState>;
  /** Applies the batch atomically: all of it or none of it. */
  commit(batch: CommitBatch): Promise<void>;
  /** Indexed read-model query (local queries never touch the network, P-SYS-1). */
  query(table: string, index: string, value: string | number): Promise<Row[]>;
  count(table: string): Promise<number>;
  close(): Promise<void>;
}

export class OwnershipError extends Error {
  override readonly name = "OwnershipError";
}

/** Refuses a batch that writes a store through a non-owner (ADR 0021 §10). */
export function assertOwnership(batch: CommitBatch, owners: ReadonlyMap<string, string>): void {
  for (const change of batch.rows) {
    const owner = owners.get(change.table);
    if (!owner) throw new OwnershipError(`store ${change.table} is not declared`);
    if (owner !== change.owner)
      throw new OwnershipError(`store ${change.table} is owned by ${owner}, not ${change.owner}`);
    if (
      (KERNEL_STORES as readonly string[]).includes(change.table) ||
      (DOC_STORES as readonly string[]).includes(change.table)
    ) {
      throw new OwnershipError(`store ${change.table} is reserved for the kernel`);
    }
  }
}

export function storeOwners(projectionStores: ReadonlyMap<string, StoreSpec>): Map<string, string> {
  const owners = new Map<string, string>();
  for (const s of KERNEL_STORES) owners.set(s, KERNEL_OWNER);
  for (const s of DOC_STORES) owners.set(s, DOCS_OWNER);
  for (const [table, spec] of projectionStores) {
    if (owners.has(table))
      throw new OwnershipError(`store ${table} already owned by ${owners.get(table) ?? "?"}`);
    owners.set(table, spec.owner);
  }
  return owners;
}
