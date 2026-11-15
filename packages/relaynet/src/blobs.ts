/**
 * Content-addressed blobs (evidence files) with deferred sync (relaynet RN-08). Events reference blobs by
 * SHA-256; files travel later, over any live session, in chunks, and are verified on completion.
 */
import { Dexie, type Table } from "dexie";
import { sha256Hex, type Kernel } from "@ghostrelay/kernel/core";

export interface BlobMeta {
  hash: string;
  size: number;
  mime: string;
  createdAt: number;
  /** Peer devices that confirmed receiving the whole file (BLOB_ACK). */
  sentTo: string[];
}

export interface BlobStore {
  has(hash: string): Promise<boolean>;
  get(hash: string): Promise<Uint8Array | null>;
  /** Stores bytes under their SHA-256; refuses bytes that do not match `hash`. */
  put(hash: string, bytes: Uint8Array, mime?: string): Promise<void>;
  meta(hash: string): Promise<BlobMeta | null>;
  markSent(hash: string, peer: string): Promise<void>;
  list(): Promise<BlobMeta[]>;
}

export class BlobIntegrityError extends Error {
  override readonly name = "BlobIntegrityError";
}

export function blobHash(bytes: Uint8Array): string {
  return sha256Hex(bytes);
}

export class MemoryBlobStore implements BlobStore {
  private readonly data = new Map<string, { bytes: Uint8Array; meta: BlobMeta }>();
  has(hash: string): Promise<boolean> {
    return Promise.resolve(this.data.has(hash));
  }
  get(hash: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.data.get(hash)?.bytes.slice() ?? null);
  }
  put(hash: string, bytes: Uint8Array, mime = "application/octet-stream"): Promise<void> {
    if (blobHash(bytes) !== hash)
      return Promise.reject(new BlobIntegrityError("blob bytes do not match their hash"));
    if (!this.data.has(hash))
      this.data.set(hash, {
        bytes: bytes.slice(),
        meta: { hash, size: bytes.length, mime, createdAt: Date.now(), sentTo: [] },
      });
    return Promise.resolve();
  }
  meta(hash: string): Promise<BlobMeta | null> {
    const m = this.data.get(hash)?.meta;
    return Promise.resolve(m ? { ...m, sentTo: [...m.sentTo] } : null);
  }
  markSent(hash: string, peer: string): Promise<void> {
    const m = this.data.get(hash)?.meta;
    if (m && !m.sentTo.includes(peer)) m.sentTo.push(peer);
    return Promise.resolve();
  }
  list(): Promise<BlobMeta[]> {
    return Promise.resolve(
      [...this.data.values()].map((v) => ({ ...v.meta, sentTo: [...v.meta.sentTo] })),
    );
  }
}

interface BlobRow extends BlobMeta {
  bytes: Uint8Array;
}

/** Browser blob store in its own IndexedDB database (owner: relaynet.blobs). */
export class DexieBlobStore implements BlobStore {
  private readonly db: Dexie;
  private readonly table: Table<BlobRow, string>;
  constructor(
    name: string,
    options: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } = {},
  ) {
    this.db = new Dexie(name, {
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    });
    this.db.version(1).stores({ blobs: "hash, createdAt" });
    this.table = this.db.table<BlobRow, string>("blobs");
  }
  async has(hash: string): Promise<boolean> {
    return (await this.table.where("hash").equals(hash).count()) > 0;
  }
  async get(hash: string): Promise<Uint8Array | null> {
    const row = await this.table.get(hash);
    if (!row) return null;
    const bytes = new Uint8Array(row.bytes);
    if (blobHash(bytes) !== hash) throw new BlobIntegrityError(`stored blob ${hash} is corrupted`);
    return bytes;
  }
  async put(hash: string, bytes: Uint8Array, mime = "application/octet-stream"): Promise<void> {
    if (blobHash(bytes) !== hash)
      throw new BlobIntegrityError("blob bytes do not match their hash");
    if (await this.has(hash)) return;
    await this.table.put({
      hash,
      bytes: bytes.slice(),
      size: bytes.length,
      mime,
      createdAt: Date.now(),
      sentTo: [],
    });
  }
  async meta(hash: string): Promise<BlobMeta | null> {
    const row = await this.table.get(hash);
    if (!row) return null;
    return metaOf(row);
  }
  async markSent(hash: string, peer: string): Promise<void> {
    await this.db.transaction("rw", this.table, async () => {
      const row = await this.table.get(hash);
      if (row && !row.sentTo.includes(peer))
        await this.table.update(hash, { sentTo: [...row.sentTo, peer] });
    });
  }
  async list(): Promise<BlobMeta[]> {
    const rows = await this.table.toArray();
    return rows.map(metaOf);
  }
}

function metaOf(row: BlobRow): BlobMeta {
  return {
    hash: row.hash,
    size: row.size,
    mime: row.mime,
    createdAt: row.createdAt,
    sentTo: [...row.sentTo],
  };
}

/** Blob hashes referenced by accepted events of the given types (payload field `sha256`). */
export function referencedBlobHashes(
  kernel: Kernel,
  types: readonly string[] = ["evidence.attached"],
): string[] {
  const out = new Set<string>();
  for (const e of kernel.linearized()) {
    const h = e.payload["sha256"];
    if (types.includes(e.header.type) && typeof h === "string" && /^[0-9a-f]{64}$/.test(h))
      out.add(h);
  }
  return [...out].sort();
}

/** What a SyncNode needs to exchange blobs. */
export interface BlobSync {
  store: BlobStore;
  /** Referenced hashes this replica does not hold yet. */
  wanted(): Promise<string[]>;
}

export function blobSync(kernel: Kernel, store: BlobStore, types?: readonly string[]): BlobSync {
  return {
    store,
    async wanted() {
      const out: string[] = [];
      for (const h of referencedBlobHashes(kernel, types)) if (!(await store.has(h))) out.push(h);
      return out;
    },
  };
}
