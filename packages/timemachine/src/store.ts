/**
 * Local persistence port. Everything stored here is derived or working data: dropping it loses no fact.
 */
import type { Checkpoint } from "./checkpoints";
import type { ReceiptSink } from "./times";
import type { SnapshotRecord } from "./snapshots";
import type { InvestigationWorkspace } from "./workspace";

export interface TimeMachineStore extends ReceiptSink {
  loadCheckpoints(): Promise<Checkpoint[]>;
  putCheckpoints(items: readonly Checkpoint[]): Promise<void>;
  clearCheckpoints(): Promise<void>;
  listSnapshots(): Promise<SnapshotRecord[]>;
  putSnapshot(s: SnapshotRecord): Promise<void>;
  deleteSnapshot(id: string): Promise<void>;
  listWorkspaces(): Promise<InvestigationWorkspace[]>;
  putWorkspace(w: InvestigationWorkspace): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;
  close(): Promise<void>;
}

export class MemoryTimeMachineStore implements TimeMachineStore {
  private checkpoints: Checkpoint[] = [];
  private snapshots = new Map<string, SnapshotRecord>();
  private workspaces = new Map<string, InvestigationWorkspace>();
  private receipts = new Map<string, number | null>();

  loadCheckpoints(): Promise<Checkpoint[]> {
    return Promise.resolve([...this.checkpoints]);
  }
  putCheckpoints(items: readonly Checkpoint[]): Promise<void> {
    this.checkpoints.push(...items);
    return Promise.resolve();
  }
  clearCheckpoints(): Promise<void> {
    this.checkpoints = [];
    return Promise.resolve();
  }
  listSnapshots(): Promise<SnapshotRecord[]> {
    return Promise.resolve([...this.snapshots.values()].sort((a, b) => a.createdAt - b.createdAt));
  }
  putSnapshot(s: SnapshotRecord): Promise<void> {
    this.snapshots.set(s.id, s);
    return Promise.resolve();
  }
  deleteSnapshot(id: string): Promise<void> {
    this.snapshots.delete(id);
    return Promise.resolve();
  }
  listWorkspaces(): Promise<InvestigationWorkspace[]> {
    return Promise.resolve([...this.workspaces.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  }
  putWorkspace(w: InvestigationWorkspace): Promise<void> {
    this.workspaces.set(w.id, w);
    return Promise.resolve();
  }
  deleteWorkspace(id: string): Promise<void> {
    this.workspaces.delete(id);
    return Promise.resolve();
  }
  load(): Promise<Map<string, number | null>> {
    return Promise.resolve(new Map(this.receipts));
  }
  put(entries: readonly { id: string; at: number | null }[]): Promise<void> {
    for (const e of entries) this.receipts.set(e.id, e.at);
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}
