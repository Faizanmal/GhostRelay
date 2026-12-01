/** IndexedDB checkpoint store for browsers (Dexie 4, same library as the kernel's persistence). */
import Dexie, { type Table } from "dexie";
import type { CheckpointStore } from "./checkpoint";

interface Row {
  thread: string;
  data: string;
  savedAt: number;
}

class CheckpointDb extends Dexie {
  threads!: Table<Row, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ threads: "thread" });
  }
}

export class DexieCheckpointStore implements CheckpointStore {
  private readonly db: CheckpointDb;
  constructor(name: string) {
    this.db = new CheckpointDb(name);
  }
  async load(thread: string): Promise<string | null> {
    return (await this.db.threads.get(thread))?.data ?? null;
  }
  async save(thread: string, data: string): Promise<void> {
    await this.db.threads.put({ thread, data, savedAt: Date.now() });
  }
  async remove(thread: string): Promise<void> {
    await this.db.threads.delete(thread);
  }
}
