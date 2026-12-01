/**
 * Isolated scenario branching (requirements R10, R11). A scenario is a base cut plus synthetic events folded
 * through the same projectors on an in-memory fork. Nothing reaches the ledger: the fork has no write path,
 * synthetic events are never given to `Kernel.ingest`, and every output is labeled SIMULATED.
 *
 * Authorization of synthetic events is assumed, not checked. Payloads are validated by the registry like real
 * events, and the roles a real author would need are reported.
 */
import {
  canonicalJson,
  mergeClocks,
  payloadDigest,
  sha256Hex,
  type CanonicalValue,
  type EventHeader,
  type EventRegistry,
  type Payload,
  type ProjectedEvent,
  type Role,
} from "@ghostrelay/kernel/core";
import type { Cut, SuspectPolicy } from "./cut";
import { diffStates, type StateDiff } from "./diff";
import type { Lens } from "./lens";
import type { HistoricalState, Replayer } from "./replay";

export const SYNTHETIC_DEVICE = "SYNTHETIC";
export const SIMULATED_LABEL = "SIMULATED" as const;

export interface Override {
  /** Human description shown in the UI. Not part of the outcome hash. */
  label: string;
  type: string;
  aggregate: { type: string; id: string };
  payload: Payload;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  base: Cut;
  suspect?: SuspectPolicy;
  overrides: readonly Override[];
}

export interface ScenarioRejection {
  index: number;
  label: string;
  reason: string;
}

export interface SyntheticEvent {
  synthetic: true;
  id: string;
  header: EventHeader;
  payload: Payload;
  label: string;
}

export interface LensOutcome<V> {
  id: string;
  version: number;
  base: V;
  result: V;
  baseMetrics: Readonly<Record<string, number>>;
  resultMetrics: Readonly<Record<string, number>>;
  /** result − base per metric. */
  deltas: Readonly<Record<string, number>>;
  score: number;
}

export interface ScenarioSuccess<V> {
  ok: true;
  simulated: true;
  label: typeof SIMULATED_LABEL;
  definitionId: string;
  name: string;
  base: HistoricalState;
  state: HistoricalState;
  diff: StateDiff;
  synthetic: readonly SyntheticEvent[];
  baseHash: string;
  overridesHash: string;
  resultHash: string;
  outcomeHash: string;
  assumptions: readonly string[];
  requiredRoles: readonly { label: string; roles: readonly Role[] }[];
  lens: LensOutcome<V> | null;
  failure: { projector: string; event: string; error: string } | null;
}

export interface ScenarioFailure {
  ok: false;
  simulated: true;
  label: typeof SIMULATED_LABEL;
  definitionId: string;
  errors: readonly ScenarioRejection[];
}

export type ScenarioResult<V> = ScenarioSuccess<V> | ScenarioFailure;

const enc = (v: unknown): Uint8Array =>
  new TextEncoder().encode(canonicalJson(v as CanonicalValue));

/** Hash of what the overrides do (labels excluded), in order. */
export function overridesHash(overrides: readonly Override[]): string {
  return sha256Hex(
    enc(overrides.map((o) => ({ type: o.type, aggregate: o.aggregate, payload: o.payload }))),
  );
}

export const ASSUMPTIONS: readonly string[] = [
  "SIMULATED: this is a hypothetical branch. No ledger event was written and no effect ran.",
  "Authorization of the hypothetical events is assumed, not checked. The roles a real author needs are listed.",
  "Projectors ran on the cut plus the synthetic events only. Telemetry and external systems were not simulated unless a lens says so.",
];

export class Fork {
  constructor(
    private readonly replayer: Replayer,
    private readonly registry: EventRegistry,
    private readonly workspaceId: string,
  ) {}

  /** Validate overrides without running anything. */
  validate(overrides: readonly Override[]): {
    errors: ScenarioRejection[];
    payloads: Payload[];
    roles: { label: string; roles: readonly Role[] }[];
  } {
    const errors: ScenarioRejection[] = [];
    const payloads: Payload[] = [];
    const roles: { label: string; roles: readonly Role[] }[] = [];
    overrides.forEach((o, index) => {
      const def = this.registry.get(o.type);
      if (!def) {
        errors.push({ index, label: o.label, reason: `unknown event type ${o.type}` });
        payloads.push({});
        return;
      }
      const v = this.registry.validate(o.type, o.aggregate.type, def.current, o.payload);
      if (v.kind === "ok") {
        payloads.push(v.payload);
        roles.push({ label: o.label, roles: def.roles });
      } else {
        errors.push({
          index,
          label: o.label,
          reason: v.kind === "invalid" ? v.detail : `unknown event type ${o.type}`,
        });
        payloads.push({});
      }
    });
    return { errors, payloads, roles };
  }

  run<V = never>(def: ScenarioDefinition, lens?: Lens<V>): ScenarioResult<V> {
    const checked = this.validate(def.overrides);
    if (checked.errors.length)
      return {
        ok: false,
        simulated: true,
        label: SIMULATED_LABEL,
        definitionId: def.id,
        errors: checked.errors,
      };
    const ledger = this.replayer.ledger;
    const resolved = this.replayer.resolve(def.base, def.suspect ?? "exclude");
    // One fold: capture the base (detached copy of immutable rows), then extend the same engine.
    const fold = this.replayer.foldEngine(resolved, { deposit: true });
    const base = this.replayer.capture(fold, resolved);

    const past = mergeClocks(resolved.events.map((e) => e.vc));
    const synthetic: SyntheticEvent[] = [];
    const projected: ProjectedEvent[] = [];
    def.overrides.forEach((o, i) => {
      const payload = checked.payloads[i] ?? {};
      const regDef = this.registry.get(o.type);
      const header: EventHeader = {
        v: 1,
        ws: this.workspaceId,
        dev: SYNTHETIC_DEVICE,
        actor: "scenario",
        seq: i + 1,
        prev: null,
        deps: [],
        lamport: ledger.maxLamport + 1 + i,
        wall: ledger.maxWall,
        agg: { type: o.aggregate.type, id: o.aggregate.id },
        type: o.type,
        schema: regDef?.current ?? 1,
        payloadDigest: payloadDigest(payload),
      };
      const id = sha256Hex(
        enc({ scenario: def.id, index: i, type: o.type, aggregate: o.aggregate, payload }),
      );
      const vc = mergeClocks([past], { dev: SYNTHETIC_DEVICE, seq: i + 1 });
      synthetic.push({ synthetic: true, id, header, payload, label: o.label });
      projected.push({ id, header, payload, vc });
    });
    fold.engine.update(projected, new Set());
    const state = this.replayer.capture(fold, resolved, true);

    const oh = overridesHash(def.overrides);
    let lensOut: LensOutcome<V> | null = null;
    if (lens) {
      const b = lens.evaluate(base);
      const r = lens.evaluate(state);
      const bm = lens.metrics(b);
      const rm = lens.metrics(r);
      const deltas: Record<string, number> = {};
      for (const k of new Set([...Object.keys(bm), ...Object.keys(rm)]))
        deltas[k] = (rm[k] ?? 0) - (bm[k] ?? 0);
      lensOut = {
        id: lens.id,
        version: lens.version,
        base: b,
        result: r,
        baseMetrics: bm,
        resultMetrics: rm,
        deltas,
        score: lens.score(rm),
      };
    }
    const outcomeHash = sha256Hex(
      enc({
        v: 1,
        baseHash: base.stateHash(),
        overridesHash: oh,
        resultHash: state.stateHash(),
        lens: lensOut
          ? { id: lensOut.id, version: lensOut.version, metrics: lensOut.resultMetrics }
          : null,
      }),
    );
    return {
      ok: true,
      simulated: true,
      label: SIMULATED_LABEL,
      definitionId: def.id,
      name: def.name,
      base,
      state,
      diff: diffStates(base, state),
      synthetic,
      baseHash: base.stateHash(),
      overridesHash: oh,
      resultHash: state.stateHash(),
      outcomeHash,
      assumptions: ASSUMPTIONS,
      requiredRoles: checked.roles,
      lens: lensOut,
      failure: fold.engine.failure,
    };
  }
}

export interface AlternativeRow {
  definitionId: string;
  name: string;
  ok: boolean;
  rank: number | null;
  score: number | null;
  metrics: Readonly<Record<string, number>> | null;
  deltas: Readonly<Record<string, number>> | null;
  outcomeHash: string | null;
  errors: readonly ScenarioRejection[];
}

export interface AlternativesComparison {
  simulated: true;
  label: typeof SIMULATED_LABEL;
  rankingRule: string;
  rows: readonly AlternativeRow[];
  /** Hash over every row's outcome hash in rank order: equal inputs, equal hash. */
  comparisonHash: string;
}

/** Run alternatives that share one base and rank them by the lens score (advisory). */
export function compareAlternatives<V>(
  fork: Fork,
  lens: Lens<V>,
  alternatives: readonly ScenarioDefinition[],
): AlternativesComparison {
  const rows: AlternativeRow[] = alternatives.map((def) => {
    const r = fork.run(def, lens);
    if (!r.ok)
      return {
        definitionId: def.id,
        name: def.name,
        ok: false,
        rank: null,
        score: null,
        metrics: null,
        deltas: null,
        outcomeHash: null,
        errors: r.errors,
      };
    return {
      definitionId: def.id,
      name: def.name,
      ok: true,
      rank: null,
      score: r.lens?.score ?? null,
      metrics: r.lens?.resultMetrics ?? null,
      deltas: r.lens?.deltas ?? null,
      outcomeHash: r.outcomeHash,
      errors: [],
    };
  });
  const ranked = rows
    .filter((r) => r.ok && r.score !== null)
    .sort(
      (a, b) =>
        (a.score ?? 0) - (b.score ?? 0) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
        (a.definitionId < b.definitionId ? -1 : 1),
    );
  ranked.forEach((r, i) => {
    r.rank = i + 1;
  });
  const ordered = [...ranked, ...rows.filter((r) => !ranked.includes(r))];
  return {
    simulated: true,
    label: SIMULATED_LABEL,
    rankingRule: lens.rankingRule,
    rows: ordered,
    comparisonHash: sha256Hex(enc(ordered.map((r) => [r.definitionId, r.rank, r.outcomeHash]))),
  };
}
