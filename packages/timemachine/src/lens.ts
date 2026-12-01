/**
 * Domain lens port. TimeMachine does not know what a twin or a work order is: the composition root supplies a
 * lens that turns a projection state into domain facts and integer metrics. Keeps this package free of imports
 * from other modules (invariant 9).
 */
import type { RowReader } from "./replay";

export interface Lens<V> {
  readonly id: string;
  readonly version: number;
  evaluate(state: RowReader): V;
  /** Safe integers only: they enter outcome hashes and evidence. */
  metrics(value: V): Readonly<Record<string, number>>;
  /** Lower is better. Must be a pure function of the metrics. */
  score(metrics: Readonly<Record<string, number>>): number;
  /** Human-readable statement of how `score` ranks alternatives. Shown next to every ranking. */
  readonly rankingRule: string;
}
