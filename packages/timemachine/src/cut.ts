/**
 * Cuts: which ledger events a historical view includes (requirements, Terms).
 *
 *  causal    closure of the named events (their causal past). Stable under late events (P-REPL-4).
 *  position  the first k events of the linearization. Late events can change what the first k are.
 *  axis      the first k events when ordered by another time axis.
 *  occurred  events whose occurrence claim is at or before t (optionally one clock source only).
 *  received  events this node held at or before t, from the receipt log. Unknown receipts are excluded.
 */
import type { ProjectedEvent } from "@ghostrelay/kernel/core";
import { TimeMachineError } from "./errors";
import type { OccurredSource, PreparedEvent, PreparedLedger } from "./ledger";

export const AXES = ["causal", "occurred", "observed", "received"] as const;
export type Axis = (typeof AXES)[number];

export type Cut =
  | { kind: "causal"; ids: readonly string[] }
  | { kind: "position"; k: number }
  | { kind: "axis"; axis: Axis; k: number; source?: OccurredSource }
  | { kind: "occurred"; t: number; source?: OccurredSource }
  | { kind: "received"; t: number };

export type SuspectPolicy = "exclude" | "include";

export interface CutSemantics {
  label: string;
  /** True when late-arriving events can never change this cut's content. */
  stableUnderLateEvents: boolean;
  note: string;
}

export interface ResolvedCut {
  cut: Cut;
  suspect: SuspectPolicy;
  /** Ids of the timeline events in the cut. */
  ids: ReadonlySet<string>;
  /** Timeline events in the cut, in linearization order. */
  events: readonly PreparedEvent[];
  /** The subsequence that is folded: projectable, and VALID unless `suspect: "include"`. */
  foldable: readonly PreparedEvent[];
  /** Foldable events as projector input. */
  projected: readonly ProjectedEvent[];
  /** SUSPECT events in the cut (shown, and folded only under `include`). */
  suspectInCut: readonly string[];
  /** Events skipped because no receipt time is known (`received` cuts). */
  unknownReceipt: number;
  /**
   * When the foldable subsequence is exactly the first `m` foldable events of the whole ledger under the same
   * policy, m. Lets the replayer reuse cached rolling digests.
   */
  headPrefix: number | null;
  semantics: CutSemantics;
}

export function foldableOf(e: PreparedEvent, suspect: SuspectPolicy): boolean {
  return e.projected !== null && (e.status === "VALID" || suspect === "include");
}

const keyOf = (e: PreparedEvent, axis: Axis): number => {
  switch (axis) {
    case "causal":
      return e.linIndex;
    case "occurred":
      return e.occurredAt;
    case "observed":
      return e.observedAt;
    case "received":
      return e.receivedAt ?? Number.POSITIVE_INFINITY;
  }
};

/** Events ordered by an axis, ties broken by linearization so the order is total and deterministic. */
export function orderedBy(
  ledger: PreparedLedger,
  axis: Axis,
  source?: OccurredSource,
): PreparedEvent[] {
  let list = [...ledger.events];
  if (axis === "received") list = list.filter((e) => e.receivedAt !== null);
  if (axis === "occurred" && source) list = list.filter((e) => e.occurredSource === source);
  return list.sort((a, b) => keyOf(a, axis) - keyOf(b, axis) || a.linIndex - b.linIndex);
}

export function describeCut(cut: Cut): CutSemantics {
  switch (cut.kind) {
    case "causal":
      return {
        label: "Causal cut",
        stableUnderLateEvents: true,
        note: "Everything in the causal past of the selected events. Late events cannot change it.",
      };
    case "position":
      return {
        label: "Linearization position",
        stableUnderLateEvents: false,
        note: "The first events of the current linearization. A late event can change which events these are.",
      };
    case "axis":
      return {
        label: `Order by ${cut.axis} time`,
        stableUnderLateEvents: false,
        note:
          cut.axis === "causal"
            ? "The first events of the current linearization."
            : `The first events ordered by ${cut.axis} time, a claim or local measurement. Not guaranteed to be causally closed.`,
      };
    case "occurred":
      return {
        label: "Occurrence time",
        stableUnderLateEvents: false,
        note: "Events whose author claims they happened by this time. Claims can be wrong and late events can add to the cut. Not guaranteed to be causally closed.",
      };
    case "received":
      return {
        label: "Known to this node",
        stableUnderLateEvents: true,
        note: "What this node held at that time, from its own receipt log. Events with unknown receipt time are excluded.",
      };
  }
}

function closureIds(ledger: PreparedLedger, ids: readonly string[]): Set<string> {
  const merged: Record<string, number> = {};
  for (const id of ids) {
    const e = ledger.byId.get(id);
    if (!e) throw new TimeMachineError("UnknownEvent", `unknown event ${id}`);
    for (const [dev, seq] of Object.entries(e.vc)) if ((merged[dev] ?? 0) < seq) merged[dev] = seq;
  }
  const out = new Set<string>();
  for (const e of ledger.events)
    if ((merged[e.event.header.dev] ?? 0) >= e.event.header.seq) out.add(e.id);
  return out;
}

export function resolveCut(
  ledger: PreparedLedger,
  cut: Cut,
  suspect: SuspectPolicy = "exclude",
): ResolvedCut {
  let ids: Set<string>;
  let unknownReceipt = 0;
  let prefixOfTimeline: number | null = null;
  switch (cut.kind) {
    case "causal":
      ids = closureIds(ledger, cut.ids);
      break;
    case "position": {
      if (!Number.isSafeInteger(cut.k) || cut.k < 0)
        throw new TimeMachineError("InvalidCut", "position must be a non-negative integer");
      const k = Math.min(cut.k, ledger.events.length);
      ids = new Set(ledger.events.slice(0, k).map((e) => e.id));
      prefixOfTimeline = k;
      break;
    }
    case "axis": {
      if (!Number.isSafeInteger(cut.k) || cut.k < 0)
        throw new TimeMachineError("InvalidCut", "k must be a non-negative integer");
      const order = orderedBy(ledger, cut.axis, cut.source);
      ids = new Set(order.slice(0, cut.k).map((e) => e.id));
      if (cut.axis === "causal") prefixOfTimeline = Math.min(cut.k, ledger.events.length);
      break;
    }
    case "occurred": {
      ids = new Set(
        ledger.events
          .filter((e) => (!cut.source || e.occurredSource === cut.source) && e.occurredAt <= cut.t)
          .map((e) => e.id),
      );
      break;
    }
    case "received": {
      ids = new Set();
      for (const e of ledger.events) {
        if (e.receivedAt === null) unknownReceipt++;
        else if (e.receivedAt <= cut.t) ids.add(e.id);
      }
      break;
    }
  }
  const events = ledger.events.filter((e) => ids.has(e.id));
  const foldable = events.filter((e) => foldableOf(e, suspect));
  let headPrefix: number | null = null;
  if (prefixOfTimeline !== null) {
    // The foldable events of a timeline prefix are a prefix of the foldable events of the whole ledger.
    headPrefix = foldable.length;
  }
  return {
    cut,
    suspect,
    ids,
    events,
    foldable,
    projected: foldable.map((e) => e.projected).filter((p): p is ProjectedEvent => p !== null),
    suspectInCut: events.filter((e) => e.status === "SUSPECT").map((e) => e.id),
    unknownReceipt,
    headPrefix,
    semantics: describeCut(cut),
  };
}

/** Whether `a` happened before `b` (a is in b's causal past). Concurrent and equal events are not before. */
export function happenedBefore(a: PreparedEvent, b: PreparedEvent): boolean {
  if (a.id === b.id) return false;
  return (b.vc[a.event.header.dev] ?? 0) >= a.event.header.seq;
}

export function concurrent(a: PreparedEvent, b: PreparedEvent): boolean {
  return a.id !== b.id && !happenedBefore(a, b) && !happenedBefore(b, a);
}
