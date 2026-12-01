/** IndexedDB adapter for the TimeMachine store (Dexie). Browser, or Node with fake-indexeddb in tests. */
import Dexie, { type Table } from "dexie";
import { SnapshotSchema, type SnapshotRecord } from "./snapshots";
import type { Checkpoint } from "./checkpoints";
import { TimeMachineError } from "./errors";
import type { TimeMachineStore } from "./store";
import { WorkspaceSchema, type InvestigationWorkspace } from "./workspace";

interface ReceiptRow {
  id: string;
  at: number | null;
}
interface CheckpointRow extends Checkpoint {
  key: string;
}

class TimeMachineDb extends Dexie {
  checkpoints!: Table<CheckpointRow, string>;
  snapshots!: Table<SnapshotRecord, string>;
  workspaces!: Table<InvestigationWorkspace, string>;
  receipts!: Table<ReceiptRow, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({
      checkpoints: "key",
      snapshots: "id, createdAt",
      workspaces: "id, updatedAt",
      receipts: "id",
    });
  }
}

export class DexieTimeMachineStore implements TimeMachineStore {
  private readonly db: TimeMachineDb;
  constructor(name: string) {
    this.db = new TimeMachineDb(name);
  }

  private async guard<T>(what: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      throw new TimeMachineError(
        "StoreFailure",
        `${what}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  loadCheckpoints(): Promise<Checkpoint[]> {
    return this.guard("load checkpoints", async () =>
      (await this.db.checkpoints.toArray()).map((r) => ({
        position: r.position,
        digest: r.digest,
        state: r.state,
        stateHash: r.stateHash,
        signature: r.signature,
      })),
    );
  }
  putCheckpoints(items: readonly Checkpoint[]): Promise<void> {
    return this.guard("save checkpoints", async () => {
      await this.db.checkpoints.bulkPut(
        items.map((c) => ({ ...c, key: `${c.signature}|${c.digest}` })),
      );
    });
  }
  clearCheckpoints(): Promise<void> {
    return this.guard("clear checkpoints", () => this.db.checkpoints.clear());
  }
  listSnapshots(): Promise<SnapshotRecord[]> {
    // Stored records are validated on read: a damaged row is reported, never shown.
    return this.guard("list snapshots", async () =>
      (await this.db.snapshots.orderBy("createdAt").toArray()).map((r) => SnapshotSchema.parse(r)),
    );
  }
  putSnapshot(s: SnapshotRecord): Promise<void> {
    return this.guard("save snapshot", async () => {
      await this.db.snapshots.put(s);
    });
  }
  deleteSnapshot(id: string): Promise<void> {
    return this.guard("delete snapshot", () => this.db.snapshots.delete(id));
  }
  listWorkspaces(): Promise<InvestigationWorkspace[]> {
    return this.guard("list workspaces", async () =>
      (await this.db.workspaces.orderBy("updatedAt").reverse().toArray()).map((r) =>
        WorkspaceSchema.parse(r),
      ),
    );
  }
  putWorkspace(w: InvestigationWorkspace): Promise<void> {
    return this.guard("save workspace", async () => {
      await this.db.workspaces.put(WorkspaceSchema.parse(w));
    });
  }
  deleteWorkspace(id: string): Promise<void> {
    return this.guard("delete workspace", () => this.db.workspaces.delete(id));
  }
  load(): Promise<Map<string, number | null>> {
    return this.guard("load receipts", async () => {
      const rows = await this.db.receipts.toArray();
      return new Map(rows.map((r) => [r.id, r.at]));
    });
  }
  put(entries: readonly { id: string; at: number | null }[]): Promise<void> {
    return this.guard("save receipts", async () => {
      await this.db.receipts.bulkPut(entries.map((e) => ({ id: e.id, at: e.at })));
    });
  }
  async close(): Promise<void> {
    this.db.close();
    await Promise.resolve();
  }
}
