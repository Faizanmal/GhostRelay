/**
 * Playback over a chosen axis (requirements R3). A pure state machine: time enters only through `tick(dtMs)`,
 * so the same inputs give the same positions (P-TM-4). The position is the number of events included.
 */
import { orderedBy, type Axis, type Cut } from "./cut";
import type { OccurredSource, PreparedEvent, PreparedLedger } from "./ledger";

/** Events per second. */
export const PLAYBACK_SPEEDS = [1, 2, 5, 10, 25, 50] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export class Playback {
  readonly order: readonly PreparedEvent[];
  private pos = 0;
  private isPlaying = false;
  private rate: PlaybackSpeed = 5;
  private carry = 0;

  constructor(
    ledger: PreparedLedger,
    readonly axis: Axis = "causal",
    readonly source?: OccurredSource,
  ) {
    this.order = orderedBy(ledger, axis, source);
  }

  get length(): number {
    return this.order.length;
  }
  get position(): number {
    return this.pos;
  }
  get playing(): boolean {
    return this.isPlaying;
  }
  get speed(): PlaybackSpeed {
    return this.rate;
  }
  get atEnd(): boolean {
    return this.pos >= this.order.length;
  }

  /** The most recent event included (the one that just "happened"), or null at position 0. */
  current(): PreparedEvent | null {
    return this.pos > 0 ? (this.order[this.pos - 1] ?? null) : null;
  }

  seek(k: number): number {
    const target = Math.max(0, Math.min(this.order.length, Math.trunc(k)));
    this.pos = target;
    this.carry = 0;
    if (this.atEnd) this.isPlaying = false;
    return this.pos;
  }

  step(n = 1): number {
    return this.seek(this.pos + n);
  }

  stepBack(n = 1): number {
    return this.seek(this.pos - n);
  }

  /** Position that includes the given event, or null when the event is not on this axis. */
  seekToEvent(id: string): number | null {
    const i = this.order.findIndex((e) => e.id === id);
    if (i < 0) return null;
    return this.seek(i + 1);
  }

  play(): void {
    if (this.atEnd) this.pos = 0;
    this.isPlaying = true;
  }

  pause(): void {
    this.isPlaying = false;
    this.carry = 0;
  }

  setSpeed(speed: PlaybackSpeed): void {
    this.rate = speed;
  }

  /** Advance by elapsed time. Returns the number of events stepped. Stops at the end. */
  tick(dtMs: number): number {
    if (!this.isPlaying || !(dtMs > 0)) return 0;
    this.carry += (dtMs * this.rate) / 1000;
    const n = Math.floor(this.carry);
    if (n <= 0) return 0;
    this.carry -= n;
    const before = this.pos;
    this.seek(before + n);
    if (this.atEnd) this.isPlaying = false;
    return this.pos - before;
  }

  cut(): Cut {
    return this.axis === "causal"
      ? { kind: "position", k: this.pos }
      : {
          kind: "axis",
          axis: this.axis,
          k: this.pos,
          ...(this.source ? { source: this.source } : {}),
        };
  }
}
