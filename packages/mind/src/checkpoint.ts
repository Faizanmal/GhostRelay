/**
 * Durable LangGraph checkpoints. `DurableSaver` is the library's `MemorySaver` (same checkpoint and write
 * semantics) plus write-through persistence of each thread to a `CheckpointStore`, so a run interrupted by a
 * crash, tab close or abort resumes from its last completed step on any later open.
 *
 * Checkpoints hold run state (retrieved records, findings), never provider keys. They are operational state, not
 * a source of truth: the ledger records what happened, the checkpoint records where to continue.
 */
import { MemorySaver } from "@langchain/langgraph";
import type { RunnableConfig } from "@langchain/core/runnables";

export interface CheckpointStore {
  load(threadId: string): Promise<string | null>;
  save(threadId: string, data: string): Promise<void>;
  remove(threadId: string): Promise<void>;
}

export class MemoryCheckpointStore implements CheckpointStore {
  readonly data = new Map<string, string>();
  load(t: string) {
    return Promise.resolve(this.data.get(t) ?? null);
  }
  save(t: string, d: string) {
    this.data.set(t, d);
    return Promise.resolve();
  }
  remove(t: string) {
    this.data.delete(t);
    return Promise.resolve();
  }
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

type Stored = [Uint8Array, Uint8Array, string | undefined];
type Write = [string, string, Uint8Array, string?];

interface ThreadSnapshot {
  v: number;
  storage: Record<string, Record<string, [string, string, string | null]>>;
  writes: Record<string, Record<string, [string, string, string, string]>>;
}

const threadOf = (key: string): string => (JSON.parse(key) as [string, string, string])[0];

export class DurableSaver extends MemorySaver {
  private readonly hydrated = new Set<string>();

  constructor(private readonly store: CheckpointStore) {
    super();
  }

  /** Load a thread from the store (once per saver instance). */
  async hydrate(threadId: string): Promise<boolean> {
    if (this.hydrated.has(threadId)) return this.storage[threadId] !== undefined;
    this.hydrated.add(threadId);
    const text = await this.store.load(threadId);
    if (!text) return false;
    const snap = JSON.parse(text) as ThreadSnapshot;
    if (snap.v !== 1) throw new Error("unsupported checkpoint snapshot version");
    const ns: Record<string, Record<string, Stored>> = Object.create(null) as Record<
      string,
      Record<string, Stored>
    >;
    for (const [n, byId] of Object.entries(snap.storage)) {
      const m: Record<string, Stored> = Object.create(null) as Record<string, Stored>;
      for (const [id, [c, meta, parent]] of Object.entries(byId))
        m[id] = [unb64(c), unb64(meta), parent ?? undefined];
      ns[n] = m;
    }
    this.storage[threadId] = ns;
    for (const [key, inner] of Object.entries(snap.writes)) {
      const w: Record<string, Write> = Object.create(null) as Record<string, Write>;
      for (const [k, [task, channel, value, path]] of Object.entries(inner))
        w[k] = [task, channel, unb64(value), path];
      this.writes[key] = w;
    }
    return true;
  }

  private async persist(threadId: string): Promise<void> {
    const storage: ThreadSnapshot["storage"] = {};
    for (const [n, byId] of Object.entries(this.storage[threadId] ?? {})) {
      storage[n] = {};
      for (const [id, [c, meta, parent]] of Object.entries(byId))
        storage[n][id] = [b64(c), b64(meta), parent ?? null];
    }
    const writes: ThreadSnapshot["writes"] = {};
    for (const [key, inner] of Object.entries(this.writes)) {
      if (threadOf(key) !== threadId) continue;
      writes[key] = {};
      for (const [k, [task, channel, value, path]] of Object.entries(inner))
        writes[key][k] = [task, channel, b64(value), path ?? ""];
    }
    await this.store.save(
      threadId,
      JSON.stringify({ v: 1, storage, writes } satisfies ThreadSnapshot),
    );
  }

  override async put(...args: Parameters<MemorySaver["put"]>): Promise<RunnableConfig> {
    const out = await super.put(...args);
    const t: unknown = args[0].configurable?.["thread_id"];
    if (typeof t === "string") await this.persist(t);
    return out;
  }

  override async putWrites(...args: Parameters<MemorySaver["putWrites"]>): Promise<void> {
    await super.putWrites(...args);
    const t: unknown = args[0].configurable?.["thread_id"];
    if (typeof t === "string") await this.persist(t);
  }

  override async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId);
    await this.store.remove(threadId);
  }
}
