/**
 * TimeMachine lens for TwinForge (composition root, requirements R6, R10, R11). Turns a reconstructed
 * projection into operational states and impact using TwinForge's published functions, and builds the
 * synthetic overrides and recovery alternatives for scenarios.
 *
 * Limits, stated in every result: states come from ledger facts only (alerts, assertions, relationships).
 * Telemetry is not in the ledger, so staleness is not evaluated, and all twin telemetry in this release is
 * SIMULATED.
 */
import {
  buildModel,
  deriveStates,
  dependencyGraph,
  openAlertsFrom,
  relationshipId,
  rootCauses,
  singlePointsOfFailure,
  type Criticality,
  type EntityStatus,
  type Relation,
  type SpofEntry,
  type TwinModel,
} from "@ghostrelay/twinforge";
import type { Cut, Lens, Override, RowReader, ScenarioDefinition } from "@ghostrelay/timemachine";

export const HOUR_MS = 3_600_000;

export interface TwinLensView {
  /** Twin clock the states were derived at. */
  tRef: number;
  model: TwinModel;
  states: ReadonlyMap<string, EntityStatus>;
  failed: readonly string[];
  /** Failed entities that no other failure explains. */
  roots: readonly string[];
  /** Entities down because of an upstream failure (includes consequential failures). */
  impacted: readonly string[];
  down: readonly string[];
  degraded: readonly string[];
  criticalDown: readonly string[];
  spof: readonly SpofEntry[];
  /** Triggers still waiting for a human decision. */
  pendingTriggers: readonly string[];
  simulated: true;
  limits: readonly string[];
}

export const TWIN_LENS_LIMITS: readonly string[] = [
  "States are derived from ledger facts only (alerts, state assertions, relationships). Telemetry freshness is not evaluated.",
  "All twin telemetry in this release is SIMULATED.",
];

const SEVERE: readonly Criticality[] = ["high", "critical"];

export function evaluateTwin(state: RowReader, tRef: number): TwinLensView {
  const model = buildModel(state);
  const openAlerts = openAlertsFrom(state.rows("tw_alerts"));
  const g = dependencyGraph(model);
  const states = deriveStates({
    model,
    openAlerts,
    // Telemetry is outside the ledger: treat every stream as fresh so staleness never decides a state.
    lastReading: () => tRef,
    simulatedStream: () => true,
    tRef,
    staleMs: Number.MAX_SAFE_INTEGER,
    graph: g,
  });
  const failed = [...states]
    .filter(([, s]) => s.state === "failed")
    .map(([id]) => id)
    .sort();
  const causes = rootCauses(g, failed);
  const impacted = [...causes.impacted.keys()].sort();
  const down = [...new Set([...failed, ...impacted])].sort();
  const degraded = [...states]
    .filter(([id, s]) => s.state === "degraded" && !down.includes(id))
    .map(([id]) => id)
    .sort();
  const criticalDown = down.filter((id) => {
    const c = model.entities.get(id)?.criticality;
    return c !== undefined && SEVERE.includes(c);
  });
  const pendingTriggers = state
    .rows("tw_triggers")
    .filter((r) => r["status"] === "proposed")
    .map((r) => r.id)
    .sort();
  return {
    tRef,
    model,
    states,
    failed,
    roots: causes.roots,
    impacted,
    down,
    degraded,
    criticalDown,
    spof: singlePointsOfFailure(model, g),
    pendingTriggers,
    simulated: true,
    limits: TWIN_LENS_LIMITS,
  };
}

export const TWIN_RANKING_RULE =
  "score = 100 x critical entities down + 10 x entities down (failed or impacted) + 1 x entities degraded. Lower is better. Advisory: it ignores cost, time to repair and risk.";

/** `tRef` is the twin clock at the cut: the latest `at` claim among the cut's twin events. */
export function twinLens(tRef: number): Lens<TwinLensView> {
  return {
    id: "twinforge.operational-state",
    version: 1,
    evaluate: (state) => evaluateTwin(state, tRef),
    metrics: (v) => ({
      entities: v.model.entities.size,
      failed: v.failed.length,
      impacted: v.impacted.length,
      down: v.down.length,
      criticalDown: v.criticalDown.length,
      degraded: v.degraded.length,
      pendingTriggers: v.pendingTriggers.length,
    }),
    score: (m) => (m["criticalDown"] ?? 0) * 100 + (m["down"] ?? 0) * 10 + (m["degraded"] ?? 0),
    rankingRule: TWIN_RANKING_RULE,
  };
}

// ------------------------------------------------------------------ overrides

const label = (view: TwinLensView | null, id: string): string => {
  const e = view?.model.entities.get(id);
  return e ? `${e.tag} ${e.name}` : id;
};

/** Builders for the hypothetical conditions of R10.1. Each returns one synthetic event. */
export const twinOverrides = {
  failEntity(
    view: TwinLensView | null,
    id: string,
    at: number,
    reason = "Hypothetical failure",
  ): Override {
    return {
      label: `Fail ${label(view, id)}`,
      type: "twin.state.asserted",
      aggregate: { type: "twin_entity", id },
      payload: { state: "failed", reason, expiresAt: at + HOUR_MS * 24, at },
    };
  },
  restoreEntity(view: TwinLensView | null, id: string, at: number): Override {
    return {
      label: `Restore ${label(view, id)} to service`,
      type: "twin.state.asserted",
      aggregate: { type: "twin_entity", id },
      payload: {
        state: "nominal",
        reason: "Hypothetical restoration",
        expiresAt: at + HOUR_MS * 24,
        at,
      },
    };
  },
  cutLink(
    view: TwinLensView | null,
    src: string,
    rel: Relation,
    dst: string,
    at: number,
  ): Override {
    return {
      label: `Cut link ${label(view, src)} ${rel} ${label(view, dst)}`,
      type: "twin.relationship.removed",
      aggregate: { type: "twin_rel", id: relationshipId(src, rel, dst) },
      payload: { at },
    };
  },
  addLink(
    view: TwinLensView | null,
    src: string,
    rel: Relation,
    dst: string,
    at: number,
  ): Override {
    return {
      label: `Add link ${label(view, src)} ${rel} ${label(view, dst)}`,
      type: "twin.relationship.defined",
      aggregate: { type: "twin_rel", id: relationshipId(src, rel, dst) },
      payload: { src, rel, dst, at },
    };
  },
  setCriticality(
    view: TwinLensView | null,
    id: string,
    criticality: Criticality,
    at: number,
  ): Override {
    return {
      label: `Change ${label(view, id)} criticality to ${criticality}`,
      type: "twin.entity.updated",
      aggregate: { type: "twin_entity", id },
      payload: { field: "criticality", value: criticality, at },
    };
  },
  /** Change one numeric, string or boolean property (for example a capacity). Merges with the current props. */
  setProp(
    view: TwinLensView,
    id: string,
    name: string,
    value: string | number | boolean,
    at: number,
  ): Override {
    const current = view.model.entities.get(id)?.props ?? {};
    return {
      label: `Set ${name} of ${label(view, id)} to ${String(value)}`,
      type: "twin.entity.updated",
      aggregate: { type: "twin_entity", id },
      payload: { field: "props", value: { ...current, [name]: value }, at },
    };
  },
  decideTrigger(
    triggerId: string,
    decision: "approve" | "reject",
    note: string,
    at: number,
  ): Override {
    return {
      label: `${decision === "approve" ? "Approve" : "Reject"} trigger ${triggerId}`,
      type: "twin.trigger.decided",
      aggregate: { type: "twin_trigger", id: triggerId },
      payload: { decision, note, at },
    };
  },
};

// ------------------------------------------------------------------ recovery alternatives

export const MAX_ALTERNATIVES = 9;

/**
 * Candidate recovery alternatives for the failed root causes of a cut (R11.1): restore, bring a backup
 * online, decouple dependents, plus "do nothing". Ids and order are deterministic functions of the view.
 */
export function recoveryAlternatives(
  view: TwinLensView,
  base: Cut,
  at: number,
): ScenarioDefinition[] {
  const out: ScenarioDefinition[] = [{ id: "alt-none", name: "Do nothing", base, overrides: [] }];
  const g = dependencyGraph(view.model);
  const roots = view.roots.slice(0, 3);
  for (const id of roots) {
    const name = label(view, id);
    out.push({
      id: `alt-restore-${id}`,
      name: `Restore ${name}`,
      base,
      overrides: [twinOverrides.restoreEntity(view, id, at)],
    });
    const failedEntity = view.model.entities.get(id);
    const alreadyBackedUp = new Set(g.backups.get(id) ?? []);
    const candidate = [...view.model.entities.values()]
      .filter(
        (e) =>
          e.id !== id &&
          e.kind === failedEntity?.kind &&
          !view.down.includes(e.id) &&
          !alreadyBackedUp.has(e.id),
      )
      .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))[0];
    if (candidate) {
      out.push({
        id: `alt-backup-${id}`,
        name: `Bring ${candidate.tag} online as backup for ${name}`,
        base,
        overrides: [twinOverrides.addLink(view, candidate.id, "backs_up", id, at)],
      });
    }
    const dependents = view.model.edges.filter(
      (e) =>
        (e.dst === id && (e.rel === "depends_on" || e.rel === "powered_by")) ||
        (e.src === id && e.rel === "feeds"),
    );
    if (dependents.length) {
      out.push({
        id: `alt-decouple-${id}`,
        name: `Decouple dependents of ${name} (assumes they can run without it)`,
        base,
        overrides: dependents.map((e) => twinOverrides.cutLink(view, e.src, e.rel, e.dst, at)),
      });
    }
  }
  if (roots.length > 1) {
    out.push({
      id: "alt-restore-all",
      name: "Restore every root cause",
      base,
      overrides: roots.map((id) => twinOverrides.restoreEntity(view, id, at)),
    });
  }
  return out.slice(0, MAX_ALTERNATIVES);
}

/** Twin clock at a cut: the latest `at` claim among its twin events (0 when it has none). */
export function twinClockAt(
  events: readonly { occurredSource: string; occurredAt: number; type: string }[],
): number {
  let t = 0;
  for (const e of events) {
    if (e.type.startsWith("twin.") && e.occurredSource === "payload.at")
      t = Math.max(t, e.occurredAt);
  }
  return t;
}
