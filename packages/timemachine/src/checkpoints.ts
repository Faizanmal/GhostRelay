/**
 * Checkpoints (requirements R4). A checkpoint is the projection state after folding a prefix of events, keyed
 * by the rolling digest of that prefix's event ids and by the projector-set signature. Because the key is a
 * content digest, a checkpoint is valid for every cut whose folded prefix is the same, not only for the live log.
 * `ProjectionEngine.load` re-verifies the state hash and the prefix digest before using one (P-REPL-3), and a
 * checkpoint that fails verification is dropped here and never changes a result (P-TM-2).
 */
import { concatBytes, fromHex, sha256Hex } from "@ghostrelay/kernel/core";

export const GENESIS_DIGEST = "0".repeat(64);

export interface Checkpoint {
  position: number;
  digest: string;
  state: string;
  stateHash: string;
  /** Projector set identity (`name@version,...`). */
  signature: string;
}

/** digests[i] is the rolling digest of the first i ids; the same recurrence as `ProjectionEngine`. */
export function rollingDigests(ids: readonly string[]): string[] {
  const out = [GENESIS_DIGEST];
  let d = GENESIS_DIGEST;
  for (const id of ids) {
    d = sha256Hex(concatBytes(fromHex(d), fromHex(id)));
    out.push(d);
  }
  return out;
}

export class CheckpointIndex {
  private readonly map = new Map<string, Checkpoint>();
  private fresh: Checkpoint[] = [];
  rejected = 0;

  constructor(readonly max = 512) {}

  private key(signature: string, digest: string): string {
    return `${signature}|${digest}`;
  }

  find(signature: string, digest: string, position: number): Checkpoint | undefined {
    const c = this.map.get(this.key(signature, digest));
    return c?.position === position ? c : undefined;
  }

  has(signature: string, digest: string): boolean {
    return this.map.has(this.key(signature, digest));
  }

  /** Add a checkpoint produced by a fold in this session (queued for persistence). */
  add(c: Checkpoint): void {
    this.put(c);
    this.fresh.push(c);
  }

  /** Add a checkpoint read from storage (not queued). It is verified before use like any other. */
  restore(c: Checkpoint): void {
    this.put(c);
  }

  private put(c: Checkpoint): void {
    const k = this.key(c.signature, c.digest);
    if (this.map.has(k)) return;
    this.map.set(k, c);
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  /** Drop a checkpoint that failed verification. */
  reject(c: Checkpoint): void {
    this.map.delete(this.key(c.signature, c.digest));
    this.rejected++;
  }

  /** Checkpoints added since the last call, for write-behind persistence. */
  drainNew(): Checkpoint[] {
    const out = this.fresh.filter((c) => this.map.has(this.key(c.signature, c.digest)));
    this.fresh = [];
    return out;
  }

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
    this.fresh = [];
  }
}
