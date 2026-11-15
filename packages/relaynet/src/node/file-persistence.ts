/**
 * Durable kernel persistence for Node edge nodes: an append-only JSON-lines log, one checksummed line per
 * commit, fsync before the commit is acknowledged. A torn last line (crash during write) is truncated on
 * open; damage anywhere else refuses to open. Compaction is not implemented (the log only grows).
 */
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  truncateSync,
  writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import {
  MemoryPersistence,
  type CommitBatch,
  type LoadedState,
  type Persistence,
  type StoreSpec,
} from "@ghostrelay/kernel/core";
import type { Row } from "@ghostrelay/kernel/core";

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export class FilePersistence implements Persistence {
  private readonly inner = new MemoryPersistence();
  private fd: number | null = null;
  truncatedTail = false;
  commitsReplayed = 0;

  constructor(private readonly path: string) {}

  async configure(stores: ReadonlyMap<string, StoreSpec>): Promise<void> {
    await this.inner.configure(stores);
    if (existsSync(this.path)) {
      const text = readFileSync(this.path, "utf8");
      let offset = 0;
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        const isLast = i === lines.length - 1;
        if (line === "") {
          offset += 1;
          continue;
        }
        let parsed: { c?: string; b?: string } | null = null;
        try {
          parsed = JSON.parse(line) as { c?: string; b?: string };
        } catch {
          parsed = null;
        }
        const ok = parsed !== null && typeof parsed.b === "string" && parsed.c === digest(parsed.b);
        if (!ok) {
          if (isLast || lines.slice(i + 1).every((l) => l === "")) {
            truncateSync(this.path, Buffer.byteLength(text.slice(0, offset), "utf8"));
            this.truncatedTail = true;
            break;
          }
          throw new Error(`ledger log ${this.path} is damaged at line ${String(i + 1)}`);
        }
        await this.inner.commit(JSON.parse(parsed?.b ?? "{}") as CommitBatch);
        this.commitsReplayed++;
        offset += line.length + 1;
      }
    }
    this.fd = openSync(this.path, "a");
  }

  load(): Promise<LoadedState> {
    return this.inner.load();
  }

  async commit(batch: CommitBatch): Promise<void> {
    if (this.fd === null) throw new Error("persistence not configured");
    this.inner.check(batch);
    const b = JSON.stringify(batch);
    const line = `${JSON.stringify({ c: digest(b), b })}\n`;
    writeSync(this.fd, line);
    fsyncSync(this.fd);
    await this.inner.commit(batch);
  }

  query(table: string, index: string, value: string | number): Promise<Row[]> {
    return this.inner.query(table, index, value);
  }

  count(table: string): Promise<number> {
    return this.inner.count(table);
  }

  close(): Promise<void> {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
    return Promise.resolve();
  }
}
