import { asText } from "@ghostrelay/kernel/core";
/**
 * The `twin` projector: sole owner of the `tw_*` tables (ADR 0024). Pure fold over linearized events.
 * - Entity fields resolve per property by linearization; a write that did not see the previous writer is a
 *   concurrent edit, and the overridden value stays in the entity history (07 §7, R1.3).
 * - Alerts deduplicate by `alertKey` across nodes (R4.4). Triggers follow proposed → approved/rejected →
 *   executed; a rejection concurrent with an approval prevails unless the effect already ran (deny-overrides).
 */
import type {
  CanonicalValue,
  Payload,
  ProjectedEvent,
  ProjectionContext,
  Projector,
  Row,
} from "@ghostrelay/kernel/core";
import { TWIN_EVENT_TYPES } from "./events";

export const TWIN_TABLES = [
  "tw_entities",
  "tw_edges",
  "tw_alerts",
  "tw_triggers",
  "tw_sim",
  "tw_scenarios",
] as const;

const MAX_HISTORY = 60;
type Mut = Record<string, CanonicalValue>;
// A type alias (not an interface): interfaces are not assignable to CanonicalValue's index signature.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type Ref = { dev: string; seq: number; id: string; actor: string; at: number };

const ref = (e: ProjectedEvent, at: number): Ref => ({
  dev: e.header.dev,
  seq: e.header.seq,
  id: e.id,
  actor: e.header.actor,
  at,
});
const num = (p: Payload, k: string): number => (typeof p[k] === "number" ? p[k] : 0);
const str = (p: Payload, k: string): string => (typeof p[k] === "string" ? p[k] : "");

function pushLog(row: Row | Mut | undefined, field: string, entry: CanonicalValue): Mut {
  const list = ((row?.[field] as CanonicalValue[] | undefined) ?? []).slice();
  list.push(entry);
  return {
    [field]: list.slice(-MAX_HISTORY),
    [`${field}Count`]: Number(row?.[`${field}Count`] ?? 0) + 1,
  };
}

const ENTITY_FIELDS = [
  "kind",
  "name",
  "tag",
  "zoneId",
  "position",
  "rotationDeg",
  "model",
  "criticality",
  "props",
  "streams",
  "physicalAssetId",
] as const;

function writers(row: Row): Record<string, Ref> {
  return { ...((row["writers"] as unknown as Record<string, Ref> | undefined) ?? {}) };
}

/** Apply field writes; returns the row changes plus history entries for concurrent overrides. */
function writeFields(
  row: Row,
  e: ProjectedEvent,
  ctx: ProjectionContext,
  values: Record<string, CanonicalValue>,
  at: number,
  op: string,
): Row {
  const w = writers(row);
  const conflicts = new Set((row["conflicts"] as string[] | undefined) ?? []);
  const overrode: Mut[] = [];
  for (const field of Object.keys(values)) {
    const prev = w[field];
    if (prev && !ctx.sees(prev)) {
      conflicts.add(field);
      overrode.push({
        field,
        value: row[field] ?? null,
        by: prev.actor,
        at: prev.at,
        event: prev.id,
      });
    } else {
      conflicts.delete(field);
    }
    w[field] = ref(e, at);
  }
  const log = pushLog(row, "history", {
    op,
    fields: Object.keys(values).sort(),
    values: values as CanonicalValue,
    by: e.header.actor,
    at,
    event: e.id,
    overrode,
  });
  return {
    ...row,
    ...values,
    ...log,
    writers: w,
    conflicts: [...conflicts].sort(),
    lastAt: Math.max(Number(row["lastAt"] ?? 0), at),
    lastEvent: e.id,
  };
}

function entity(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  const row = ctx.get("tw_entities", id);
  switch (e.header.type) {
    case "twin.entity.defined": {
      if (row) {
        // Two editors created the same id concurrently, or a replay of a define: keep the first, log the rest.
        ctx.put("tw_entities", {
          ...row,
          ...pushLog(
            row,
            "warnings",
            `duplicate definition by ${e.header.actor} (${e.id.slice(0, 8)}) ignored`,
          ),
          lastEvent: e.id,
        });
        return;
      }
      const values: Mut = {};
      for (const f of ENTITY_FIELDS) values[f] = p[f] ?? null;
      const base: Row = {
        id,
        retired: false,
        retiredReason: "",
        definedBy: e.header.actor,
        definedAt: at,
        assertion: null,
        history: [],
        historyCount: 0,
        warnings: [],
        warningsCount: 0,
        conflicts: [],
        writers: {},
        lastAt: at,
        lastEvent: e.id,
      };
      ctx.put("tw_entities", writeFields(base, e, ctx, values, at, "defined"));
      return;
    }
    case "twin.entity.updated": {
      if (!row) return;
      ctx.put(
        "tw_entities",
        writeFields(row, e, ctx, { [str(p, "field")]: p["value"] ?? null }, at, "updated"),
      );
      return;
    }
    case "twin.entity.placed": {
      if (!row) return;
      ctx.put(
        "tw_entities",
        writeFields(
          row,
          e,
          ctx,
          { position: p["position"] ?? null, rotationDeg: p["rotationDeg"] ?? 0 },
          at,
          "placed",
        ),
      );
      return;
    }
    case "twin.entity.retired": {
      if (!row) return;
      const referencing = edgesOf(ctx, id);
      const warn =
        referencing > 0
          ? pushLog(
              row,
              "warnings",
              `retired while referenced by ${String(referencing)} relationship(s); they are hidden`,
            )
          : {};
      ctx.put("tw_entities", {
        ...writeFields(
          row,
          e,
          ctx,
          { retired: true, retiredReason: str(p, "reason") },
          at,
          "retired",
        ),
        ...warn,
      });
      return;
    }
    case "twin.state.asserted": {
      if (!row) return;
      ctx.put("tw_entities", {
        ...row,
        assertion: {
          state: str(p, "state"),
          reason: str(p, "reason"),
          expiresAt: num(p, "expiresAt"),
          by: e.header.actor,
          at,
          event: e.id,
        },
        ...pushLog(row, "history", {
          op: "asserted",
          state: str(p, "state"),
          by: e.header.actor,
          at,
          event: e.id,
        }),
        lastEvent: e.id,
      });
      return;
    }
    case "twin.state.assertion.cleared": {
      if (!row) return;
      ctx.put("tw_entities", {
        ...row,
        assertion: null,
        ...pushLog(row, "history", {
          op: "assertion cleared",
          by: e.header.actor,
          at,
          event: e.id,
        }),
        lastEvent: e.id,
      });
      return;
    }
  }
}

function edgesOf(ctx: ProjectionContext, entityId: string): number {
  return ((ctx.get("tw_edge_refs", entityId)?.["edges"] as string[] | undefined) ?? []).length;
}

function edge(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  const row = ctx.get("tw_edges", id);
  if (e.header.type === "twin.relationship.defined") {
    indexEdge(ctx, str(p, "src"), id, true);
    indexEdge(ctx, str(p, "dst"), id, true);
    ctx.put("tw_edges", {
      id,
      src: str(p, "src"),
      rel: str(p, "rel"),
      dst: str(p, "dst"),
      removed: false,
      definedBy: e.header.actor,
      at,
      lastEvent: e.id,
    });
    return;
  }
  if (!row) return;
  indexEdge(ctx, asText(row["src"]), id, false);
  indexEdge(ctx, asText(row["dst"]), id, false);
  ctx.put("tw_edges", {
    ...row,
    removed: true,
    removedBy: e.header.actor,
    removedAt: at,
    lastEvent: e.id,
  });
}

function alert(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  const row = ctx.get("tw_alerts", id);
  switch (e.header.type) {
    case "twin.alert.raised": {
      const cleared = row?.["clearedRef"] as unknown as Ref | null | undefined;
      if (row && (row["open"] === true || !cleared || !ctx.sees(cleared))) {
        // Same alert observed by another node (or replayed): deduplicate (R4.4).
        ctx.put("tw_alerts", {
          ...row,
          duplicates: Number(row["duplicates"] ?? 0) + 1,
          observers: [
            ...new Set([...((row["observers"] as string[] | undefined) ?? []), e.header.dev]),
          ].sort(),
          lastEvent: e.id,
        });
        return;
      }
      ctx.put("tw_alerts", {
        id,
        ruleId: str(p, "ruleId"),
        entityId: str(p, "entityId"),
        streamId: str(p, "streamId"),
        metric: str(p, "metric"),
        severity: str(p, "severity"),
        detector: str(p, "detector"),
        value: p["value"] ?? null,
        threshold: p["threshold"] ?? null,
        windowStart: num(p, "windowStart"),
        detail: str(p, "detail"),
        simulated: p["simulated"] === true,
        open: true,
        raisedAt: at,
        raisedBy: e.header.actor,
        raisedRef: ref(e, at),
        clearedAt: null,
        clearedValue: null,
        clearedRef: null,
        ack: null,
        duplicates: 0,
        observers: [e.header.dev],
        occurrences: Number(row?.["occurrences"] ?? 0) + 1,
        lastEvent: e.id,
      });
      return;
    }
    case "twin.alert.cleared": {
      if (row?.["open"] !== true) return; // duplicate clear from another observer
      ctx.put("tw_alerts", {
        ...row,
        open: false,
        clearedAt: at,
        clearedValue: p["value"] ?? null,
        clearedBy: e.header.actor,
        clearedRef: ref(e, at),
        lastEvent: e.id,
      });
      return;
    }
    case "twin.alert.acknowledged": {
      if (!row) return;
      ctx.put("tw_alerts", {
        ...row,
        ack: { by: e.header.actor, note: str(p, "note"), at },
        lastEvent: e.id,
      });
      return;
    }
  }
}

function trigger(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  const row = ctx.get("tw_triggers", id);
  const logged = (r: Row, entry: Mut): Row => ({
    ...r,
    ...pushLog(r, "log", { ...entry, by: e.header.actor, at, event: e.id }),
    lastEvent: e.id,
  });
  switch (e.header.type) {
    case "twin.trigger.proposed": {
      if (row) {
        ctx.put("tw_triggers", {
          ...row,
          duplicates: Number(row["duplicates"] ?? 0) + 1,
          lastEvent: e.id,
        });
        return;
      }
      ctx.put(
        "tw_triggers",
        logged(
          {
            id,
            alertKey: str(p, "alertKey"),
            entityId: str(p, "entityId"),
            workflow: str(p, "workflow"),
            title: str(p, "title"),
            priority: str(p, "priority"),
            rationale: str(p, "rationale"),
            simulated: p["simulated"] === true,
            status: "proposed",
            proposedBy: e.header.actor,
            proposedAt: at,
            decision: null,
            decidedBy: null,
            decidedDev: null,
            decisionRef: null,
            effect: null,
            conflict: false,
            duplicates: 0,
            log: [],
            logCount: 0,
            lastEvent: e.id,
          },
          { op: "proposed" },
        ),
      );
      return;
    }
    case "twin.trigger.decided": {
      if (!row) return;
      const decision = str(p, "decision");
      const status = asText(row["status"]);
      const prior = row["decisionRef"] as unknown as Ref | null;
      const decided = {
        decision,
        decidedBy: e.header.actor,
        decidedDev: e.header.dev,
        decisionRef: ref(e, at) as unknown as CanonicalValue,
        decisionNote: str(p, "note"),
      };
      if (status === "proposed") {
        ctx.put(
          "tw_triggers",
          logged(
            { ...row, ...decided, status: decision === "approve" ? "approved" : "rejected" },
            { op: decision },
          ),
        );
        return;
      }
      // Deny-overrides: a rejection that did not see the approval wins while the effect has not run.
      if (status === "approved" && decision === "reject" && prior && !ctx.sees(prior)) {
        ctx.put(
          "tw_triggers",
          logged(
            { ...row, ...decided, status: "rejected", conflict: true },
            { op: "reject (overrides concurrent approval)" },
          ),
        );
        return;
      }
      ctx.put(
        "tw_triggers",
        logged(
          { ...row, conflict: row["conflict"] === true || (prior !== null && !ctx.sees(prior)) },
          { op: `${decision} ignored: trigger is ${status}` },
        ),
      );
      return;
    }
    case "twin.trigger.executed": {
      if (!row) return;
      if (row["status"] !== "approved") {
        // The effect ran although the trigger is not approved here (e.g. a concurrent rejection): keep it
        // visible as a conflict instead of hiding the work order that exists.
        ctx.put(
          "tw_triggers",
          logged(
            { ...row, effect: p["effect"] ?? null, conflict: true },
            { op: `executed while ${asText(row["status"])}` },
          ),
        );
        return;
      }
      ctx.put(
        "tw_triggers",
        logged(
          { ...row, status: "executed", effect: p["effect"] ?? null, executedAt: at },
          { op: "executed" },
        ),
      );
      return;
    }
  }
}

function sim(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  switch (e.header.type) {
    case "twin.sim.configured":
      ctx.put("tw_sim", {
        id,
        seed: num(p, "seed"),
        epochMs: num(p, "epochMs"),
        periodMs: num(p, "periodMs"),
        configuredBy: e.header.actor,
        at,
        lastEvent: e.id,
      });
      return;
    case "twin.sim.scenario.scheduled":
      if (ctx.get("tw_scenarios", id)) return;
      ctx.put("tw_scenarios", {
        id,
        simId: str(p, "simId"),
        scenario: str(p, "scenario"),
        targetId: str(p, "targetId"),
        startTick: num(p, "startTick"),
        durationTicks: num(p, "durationTicks"),
        note: str(p, "note"),
        cancelledAtTick: null,
        scheduledBy: e.header.actor,
        at,
        lastEvent: e.id,
      });
      return;
    case "twin.sim.scenario.cancelled": {
      const row = ctx.get("tw_scenarios", id);
      if (!row) return;
      const atTick = num(p, "atTick");
      const prev = row["cancelledAtTick"];
      ctx.put("tw_scenarios", {
        ...row,
        // Concurrent cancellations: the earliest tick wins (deterministic, order independent).
        cancelledAtTick: typeof prev === "number" ? Math.min(prev, atTick) : atTick,
        lastEvent: e.id,
      });
      return;
    }
  }
}

/** Reverse index entity → live relationship ids, owned by this projector (`tw_edge_refs`). */
function indexEdge(ctx: ProjectionContext, entityId: string, edgeId: string, live: boolean): void {
  const row = ctx.get("tw_edge_refs", entityId);
  const set = new Set((row?.["edges"] as string[] | undefined) ?? []);
  if (live) set.add(edgeId);
  else set.delete(edgeId);
  ctx.put("tw_edge_refs", { id: entityId, edges: [...set].sort() });
}

export const twinProjector: Projector = {
  name: "twin",
  version: 1,
  tables: [...TWIN_TABLES, "tw_edge_refs"],
  indexes: {
    tw_alerts: ["entityId"],
    tw_triggers: ["entityId", "status"],
    tw_edges: ["src", "dst"],
  },
  handles: TWIN_EVENT_TYPES,
  apply(e, ctx) {
    const t = e.header.type;
    if (t.startsWith("twin.entity.") || t.startsWith("twin.state.")) entity(e, ctx);
    else if (t.startsWith("twin.relationship.")) edge(e, ctx);
    else if (t.startsWith("twin.alert.")) alert(e, ctx);
    else if (t.startsWith("twin.trigger.")) trigger(e, ctx);
    else if (t.startsWith("twin.sim.")) sim(e, ctx);
  },
};
