/**
 * In-memory network for tests and simulation (relaynet R8, FaultInjectingTransport). Delivery is
 * asynchronous; faults are seeded and per direction: drop, duplicate, reorder (delay jitter), corrupt.
 */
import type { Link } from "../transport";

export interface Faults {
  drop: number;
  duplicate: number;
  /** Max extra delay in ms; random delays reorder messages. */
  jitterMs: number;
  corrupt: number;
}

export const NO_FAULTS: Faults = { drop: 0, duplicate: 0, jitterMs: 0, corrupt: 0 };

export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class LoopbackEnd implements Link {
  onMessage: ((bytes: Uint8Array) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  other: LoopbackEnd | null = null;
  closed = false;
  pending = 0;

  constructor(
    private readonly faults: () => Faults,
    private readonly random: () => number,
    readonly stats: { sent: number; dropped: number; duplicated: number; corrupted: number },
  ) {}

  send(bytes: Uint8Array): void {
    if (this.closed) throw new Error("link closed");
    const f = this.faults();
    this.stats.sent++;
    if (this.random() < f.drop) {
      this.stats.dropped++;
      return;
    }
    const copies = this.random() < f.duplicate ? 2 : 1;
    if (copies === 2) this.stats.duplicated++;
    for (let i = 0; i < copies; i++) {
      let data = bytes.slice();
      if (this.random() < f.corrupt && data.length > 0) {
        const at = Math.floor(this.random() * data.length);
        data[at] = (data[at] ?? 0) ^ (1 + Math.floor(this.random() * 255));
        this.stats.corrupted++;
      }
      const delay = f.jitterMs > 0 ? Math.floor(this.random() * f.jitterMs) : 0;
      this.pending++;
      setTimeout(() => {
        this.pending--;
        const target = this.other;
        if (!target || target.closed || this.closed) return;
        target.onMessage?.(data);
        data = new Uint8Array(0);
      }, delay);
    }
  }

  bufferedAmount(): number {
    return this.pending * 1024;
  }

  close(reason = "closed"): void {
    if (this.closed) return;
    this.closed = true;
    const other = this.other;
    setTimeout(() => {
      this.onClose?.(reason);
      if (other && !other.closed) {
        other.closed = true;
        other.onClose?.(`peer closed: ${reason}`);
      }
    }, 0);
  }
}

/** A network of named nodes; `link(a, b)` creates a duplex pair subject to the current faults and partitions. */
export class LoopbackNetwork {
  faults: Faults = { ...NO_FAULTS };
  readonly stats = { sent: 0, dropped: 0, duplicated: 0, corrupted: 0 };
  private readonly random: () => number;
  private readonly cut = new Set<string>();
  private readonly links = new Map<string, LoopbackEnd[]>();

  constructor(seed = 1) {
    this.random = seededRandom(seed);
  }

  private key(a: string, b: string): string {
    return [a, b].sort().join("|");
  }

  /** Returns [end at a, end at b]. Throws if the pair is partitioned (the dial fails). */
  link(a: string, b: string): [Link, Link] {
    if (this.cut.has(this.key(a, b))) throw new Error(`network partition between ${a} and ${b}`);
    const ea = new LoopbackEnd(() => this.faults, this.random, this.stats);
    const eb = new LoopbackEnd(() => this.faults, this.random, this.stats);
    ea.other = eb;
    eb.other = ea;
    const list = this.links.get(this.key(a, b)) ?? [];
    list.push(ea, eb);
    this.links.set(this.key(a, b), list);
    return [ea, eb];
  }

  /** Cut the pair: existing links close, new dials fail until heal. */
  partition(a: string, b: string): void {
    const k = this.key(a, b);
    this.cut.add(k);
    for (const end of this.links.get(k) ?? []) end.close("partition");
    this.links.delete(k);
  }

  heal(a: string, b: string): void {
    this.cut.delete(this.key(a, b));
  }

  healAll(): void {
    this.cut.clear();
  }

  isCut(a: string, b: string): boolean {
    return this.cut.has(this.key(a, b));
  }
}
