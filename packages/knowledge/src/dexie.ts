/**
 * Device storage for downloaded collections (IndexedDB via Dexie). Stores the signed bundle as received, and
 * re-verifies it on every load. Expired bundles are deleted on load. Removing a collection deletes its bytes.
 */
import Dexie, { type Table } from "dexie";
import {
  BundleRejected,
  acceptDownloadedBundle,
  verifySignedBundle,
  type PinStore,
} from "./bundle";
import type { OfflineIndex } from "./offline";
import type { SignedBundle } from "./schema";

interface StoredBundle {
  key: string; // `${workspaceId}/${collection}`
  workspaceId: string;
  collection: string;
  signed: SignedBundle;
  downloadedAt: number;
  expiresAt: string;
}

interface Pin {
  workspaceId: string;
  publicKey: string;
  pinnedAt: number;
}

class KnowledgeDb extends Dexie {
  bundles!: Table<StoredBundle, string>;
  pins!: Table<Pin, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({ bundles: "key, workspaceId", pins: "workspaceId" });
  }
}

export interface LoadReport {
  loaded: string[];
  expired: string[];
  rejected: { collection: string; code: string }[];
}

export class OfflineKnowledgeStore implements PinStore {
  private readonly db: KnowledgeDb;

  constructor(name = "ghostrelay-knowledge") {
    this.db = new KnowledgeDb(name);
  }

  async pinned(workspaceId: string): Promise<string | null> {
    return (await this.db.pins.get(workspaceId))?.publicKey ?? null;
  }
  async pin(workspaceId: string, publicKey: string): Promise<void> {
    await this.db.pins.put({ workspaceId, publicKey, pinnedAt: Date.now() });
  }
  /** Explicit user action after a workspace key rotation. */
  async unpin(workspaceId: string): Promise<void> {
    await this.db.pins.delete(workspaceId);
  }

  async save(
    workspaceId: string,
    raw: unknown,
    now = Date.now(),
  ): Promise<{ collection: string; documents: number }> {
    const v = await acceptDownloadedBundle(raw, { workspaceId, pins: this, now });
    await this.db.bundles.put({
      key: `${workspaceId}/${v.manifest.collection}`,
      workspaceId,
      collection: v.manifest.collection,
      signed: v.signed,
      downloadedAt: now,
      expiresAt: v.manifest.expires_at,
    });
    return { collection: v.manifest.collection, documents: v.manifest.documents.length };
  }

  async list(workspaceId: string): Promise<Omit<StoredBundle, "signed">[]> {
    return (await this.db.bundles.where("workspaceId").equals(workspaceId).toArray()).map((b) => ({
      key: b.key,
      workspaceId: b.workspaceId,
      collection: b.collection,
      downloadedAt: b.downloadedAt,
      expiresAt: b.expiresAt,
    }));
  }

  async remove(workspaceId: string, collection: string): Promise<void> {
    await this.db.bundles.delete(`${workspaceId}/${collection}`);
  }

  /** Verify every stored bundle for the workspace and load the valid ones into `index`. */
  async loadInto(index: OfflineIndex, workspaceId: string, now = Date.now()): Promise<LoadReport> {
    const report: LoadReport = { loaded: [], expired: [], rejected: [] };
    const key = await this.pinned(workspaceId);
    for (const b of await this.db.bundles.where("workspaceId").equals(workspaceId).toArray()) {
      try {
        if (!key) throw new BundleRejected("key-not-pinned", "no pinned key");
        const v = verifySignedBundle(b.signed, { workspaceId, publicKey: key, now });
        index.load(v.manifest);
        report.loaded.push(b.collection);
      } catch (e) {
        const code = e instanceof BundleRejected ? e.code : "malformed";
        if (code === "expired") report.expired.push(b.collection);
        else report.rejected.push({ collection: b.collection, code });
        await this.db.bundles.delete(b.key);
        index.remove(b.collection);
      }
    }
    return report;
  }

  close(): void {
    this.db.close();
  }
}
