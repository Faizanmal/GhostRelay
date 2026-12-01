/**
 * TwinForge command API (editor, simulator control, approvals). Each command is validated with Zod and
 * against the local projection, then appended as signed kernel events. Works offline.
 */
import { z } from "zod";
import { asText, IdentifierSchema, type SignedEvent } from "@ghostrelay/kernel/core";
import type { TwinLedger } from "./engine";
import { ASSERTABLE_STATES, SCENARIOS, relationshipId } from "./events";
import { buildModel } from "./model";
import {
  EntityDefinitionSchema,
  RELATIONS,
  RotationSchema,
  UPDATABLE_FIELDS,
  UPDATABLE_FIELD_NAMES,
  Vec3Schema,
  kindDef,
  kindProblems,
  type UpdatableField,
} from "./schema";
import { SCENARIO_INFO } from "./simulator";

export interface TwinContext {
  ledger: TwinLedger;
  /** Twin clock (simulator time) used for `at`. */
  now: () => number;
  newId?: (prefix: string) => string;
}

export type TwinErrorCode = "ValidationError" | "NotFound" | "PreconditionFailed";

export class TwinError extends Error {
  override readonly name = "TwinError";
  constructor(
    readonly code: TwinErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function newTwinId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const id = IdentifierSchema;
export const DEFAULT_SIM_ID = "sim-main";

export const TwinCommandSchema = z.discriminatedUnion("op", [
  EntityDefinitionSchema.extend({
    op: z.literal("entity.define"),
    entityId: id.optional(),
  }).strict(),
  z
    .object({
      op: z.literal("entity.update"),
      entityId: id,
      field: z.enum(UPDATABLE_FIELD_NAMES as [UpdatableField, ...UpdatableField[]]),
      value: z.unknown(),
    })
    .strict(),
  z
    .object({
      op: z.literal("entity.place"),
      entityId: id,
      position: Vec3Schema,
      rotationDeg: RotationSchema,
    })
    .strict(),
  z.object({ op: z.literal("entity.retire"), entityId: id, reason: z.string().max(300) }).strict(),
  z
    .object({ op: z.literal("relationship.define"), src: id, rel: z.enum(RELATIONS), dst: id })
    .strict(),
  z.object({ op: z.literal("relationship.remove"), relationshipId: id }).strict(),
  z
    .object({
      op: z.literal("sim.configure"),
      simId: id.default(DEFAULT_SIM_ID),
      seed: z.number().int().min(0).max(0xffffffff),
      epochMs: z.number().int().min(0),
      periodMs: z.number().int().min(100).max(3_600_000),
    })
    .strict(),
  z
    .object({
      op: z.literal("scenario.schedule"),
      scenarioId: id.optional(),
      simId: id.default(DEFAULT_SIM_ID),
      scenario: z.enum(SCENARIOS),
      targetId: id,
      startTick: z.number().int().min(0),
      durationTicks: z.number().int().min(1).max(1_000_000),
      note: z.string().max(300).default(""),
    })
    .strict(),
  z
    .object({ op: z.literal("scenario.cancel"), scenarioId: id, atTick: z.number().int().min(0) })
    .strict(),
  z
    .object({
      op: z.literal("alert.acknowledge"),
      alertKey: z.string().regex(/^[0-9a-f]{64}$/),
      note: z.string().max(500),
    })
    .strict(),
  z
    .object({
      op: z.literal("state.assert"),
      entityId: id,
      state: z.enum(ASSERTABLE_STATES),
      reason: z.string().trim().min(3).max(300),
      expiresAt: z.number().int().min(0),
    })
    .strict(),
  z
    .object({ op: z.literal("state.clearAssertion"), entityId: id, reason: z.string().max(300) })
    .strict(),
  z
    .object({
      op: z.literal("trigger.decide"),
      triggerId: id,
      decision: z.enum(["approve", "reject"]),
      note: z.string().max(500).default(""),
    })
    .strict(),
  z
    .object({
      op: z.literal("trigger.recordExecution"),
      triggerId: id,
      effect: z.object({ type: z.literal("workorder"), id }).strict(),
    })
    .strict(),
]);
export type TwinCommand = z.input<typeof TwinCommandSchema>;

export interface TwinCommandResult {
  id: string;
  events: SignedEvent[];
}

export async function executeTwin(
  ctx: TwinContext,
  input: TwinCommand,
): Promise<TwinCommandResult> {
  const parsed = TwinCommandSchema.safeParse(input);
  if (!parsed.success)
    throw new TwinError(
      "ValidationError",
      parsed.error.issues.map((i) => `${i.path.join(".") || "command"}: ${i.message}`).join("; "),
    );
  const c = parsed.data;
  const k = ctx.ledger;
  const at = Math.max(0, Math.trunc(ctx.now()));
  const mk = ctx.newId ?? newTwinId;
  const events: SignedEvent[] = [];
  const fail = (msg: string, code: TwinErrorCode = "PreconditionFailed"): never => {
    throw new TwinError(code, msg);
  };
  const emit = async (
    type: string,
    aggregate: { type: string; id: string },
    payload: Record<string, unknown>,
  ) => {
    events.push(await k.append({ type, aggregate, payload: { ...payload, at } }));
  };
  const liveEntity = (entityId: string) => {
    const row = k.get("tw_entities", entityId) ?? fail(`entity ${entityId} not found`, "NotFound");
    if (row["retired"] === true) fail(`entity ${entityId} is retired`);
    return row;
  };

  switch (c.op) {
    case "entity.define": {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- `op` is removed from the payload
      const { op: _op, entityId: given, ...definition } = c;
      const entityId = given ?? mk(definition.kind.replace(/_/g, "-"));
      if (k.get("tw_entities", entityId)) fail(`entity ${entityId} already exists`);
      const problems = kindProblems(definition);
      if (problems.length) fail(problems.join("; "), "ValidationError");
      if (definition.zoneId) {
        const zone = liveEntity(definition.zoneId);
        if (zone["kind"] !== "zone") fail(`${definition.zoneId} is not a zone`, "ValidationError");
      }
      for (const s of definition.streams) {
        if (s.via) liveEntity(s.via);
        const owner = buildModel(k).streams.get(s.streamId);
        if (owner) fail(`stream ${s.streamId} already belongs to ${owner.entityId}`);
      }
      await emit("twin.entity.defined", { type: "twin_entity", id: entityId }, definition);
      return { id: entityId, events };
    }
    case "entity.update": {
      liveEntity(c.entityId);
      const value = UPDATABLE_FIELDS[c.field].safeParse(c.value);
      if (!value.success)
        fail(`${c.field}: ${value.error.issues[0]?.message ?? "invalid"}`, "ValidationError");
      const row = liveEntity(c.entityId);
      if (c.field === "streams" || c.field === "props") {
        const candidate = EntityDefinitionSchema.safeParse({
          ...rowDefinition(row),
          [c.field]: value.data,
        });
        if (!candidate.success)
          fail(candidate.error.issues[0]?.message ?? "invalid", "ValidationError");
        else {
          const problems = kindProblems(candidate.data);
          if (problems.length) fail(problems.join("; "), "ValidationError");
        }
      }
      await emit(
        "twin.entity.updated",
        { type: "twin_entity", id: c.entityId },
        { field: c.field, value: value.data },
      );
      return { id: c.entityId, events };
    }
    case "entity.place": {
      liveEntity(c.entityId);
      await emit(
        "twin.entity.placed",
        { type: "twin_entity", id: c.entityId },
        { position: c.position, rotationDeg: c.rotationDeg },
      );
      return { id: c.entityId, events };
    }
    case "entity.retire": {
      liveEntity(c.entityId);
      await emit(
        "twin.entity.retired",
        { type: "twin_entity", id: c.entityId },
        { reason: c.reason },
      );
      return { id: c.entityId, events };
    }
    case "relationship.define": {
      if (c.src === c.dst) fail("an entity cannot relate to itself", "ValidationError");
      liveEntity(c.src);
      liveEntity(c.dst);
      const relId = relationshipId(c.src, c.rel, c.dst);
      const existing = k.get("tw_edges", relId);
      if (existing && existing["removed"] !== true) fail("this relationship already exists");
      await emit(
        "twin.relationship.defined",
        { type: "twin_rel", id: relId },
        { src: c.src, rel: c.rel, dst: c.dst },
      );
      return { id: relId, events };
    }
    case "relationship.remove": {
      const row = k.get("tw_edges", c.relationshipId) ?? fail("relationship not found", "NotFound");
      if (row["removed"] === true) fail("relationship already removed");
      await emit("twin.relationship.removed", { type: "twin_rel", id: c.relationshipId }, {});
      return { id: c.relationshipId, events };
    }
    case "sim.configure": {
      await emit(
        "twin.sim.configured",
        { type: "twin_sim", id: c.simId },
        { seed: c.seed, epochMs: c.epochMs, periodMs: c.periodMs },
      );
      return { id: c.simId, events };
    }
    case "scenario.schedule": {
      if (!k.get("tw_sim", c.simId)) fail("configure the simulator first");
      const target = liveEntity(c.targetId);
      const allowed = SCENARIO_INFO[c.scenario].targets;
      if (allowed.length && !allowed.includes(target["kind"] as never))
        fail(
          `${SCENARIO_INFO[c.scenario].label} applies to ${allowed.map((x) => kindDef(x)?.label ?? x).join(", ")}`,
          "ValidationError",
        );
      const scenarioId = c.scenarioId ?? mk("scn");
      await emit(
        "twin.sim.scenario.scheduled",
        { type: "twin_scenario", id: scenarioId },
        {
          simId: c.simId,
          scenario: c.scenario,
          targetId: c.targetId,
          startTick: c.startTick,
          durationTicks: c.durationTicks,
          note: c.note,
        },
      );
      return { id: scenarioId, events };
    }
    case "scenario.cancel": {
      if (!k.get("tw_scenarios", c.scenarioId)) fail("scenario not found", "NotFound");
      await emit(
        "twin.sim.scenario.cancelled",
        { type: "twin_scenario", id: c.scenarioId },
        { atTick: c.atTick },
      );
      return { id: c.scenarioId, events };
    }
    case "alert.acknowledge": {
      if (!k.get("tw_alerts", c.alertKey)) fail("alert not found", "NotFound");
      await emit(
        "twin.alert.acknowledged",
        { type: "twin_alert", id: c.alertKey },
        { note: c.note },
      );
      return { id: c.alertKey, events };
    }
    case "state.assert": {
      liveEntity(c.entityId);
      if (c.expiresAt <= at)
        fail("the expiry must be in the future (twin clock)", "ValidationError");
      await emit(
        "twin.state.asserted",
        { type: "twin_entity", id: c.entityId },
        { state: c.state, reason: c.reason, expiresAt: c.expiresAt },
      );
      return { id: c.entityId, events };
    }
    case "state.clearAssertion": {
      const row = liveEntity(c.entityId);
      if (!row["assertion"]) fail("no active assertion");
      await emit(
        "twin.state.assertion.cleared",
        { type: "twin_entity", id: c.entityId },
        { reason: c.reason },
      );
      return { id: c.entityId, events };
    }
    case "trigger.decide": {
      const row = k.get("tw_triggers", c.triggerId) ?? fail("trigger not found", "NotFound");
      if (row["status"] !== "proposed") fail(`trigger is already ${asText(row["status"])}`);
      await emit(
        "twin.trigger.decided",
        { type: "twin_trigger", id: c.triggerId },
        { decision: c.decision, note: c.note },
      );
      return { id: c.triggerId, events };
    }
    case "trigger.recordExecution": {
      const row = k.get("tw_triggers", c.triggerId) ?? fail("trigger not found", "NotFound");
      if (row["status"] !== "approved") fail(`trigger is ${asText(row["status"])}, not approved`);
      await emit(
        "twin.trigger.executed",
        { type: "twin_trigger", id: c.triggerId },
        { effect: c.effect },
      );
      return { id: c.triggerId, events };
    }
  }
}

function rowDefinition(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of [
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
  ])
    out[f] = row[f];
  return out;
}
