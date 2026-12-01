/**
 * TwinForge ledger events (docs/api/events-catalog.md, section "TwinForge v1"). Every payload carries `at`,
 * the author's twin clock in ms (a claim used for history display, never for authorization).
 */
import { z } from "zod";
import {
  IdentifierSchema,
  type EventDefinition,
  type Payload,
  type Role,
} from "@ghostrelay/kernel/core";
import {
  EntityDefinitionSchema,
  RELATIONS,
  RotationSchema,
  TwinClockSchema,
  UPDATABLE_FIELDS,
  UPDATABLE_FIELD_NAMES,
  Vec3Schema,
  type UpdatableField,
} from "./schema";

export const TWIN_OPERATORS: readonly Role[] = ["owner", "admin", "operator"];
/** Devices that run the rule engine (field nodes included) may record alerts and proposals. */
export const TWIN_OBSERVERS: readonly Role[] = ["owner", "admin", "operator", "field"];

const id = IdentifierSchema;
const at = TwinClockSchema;
const note = (max: number) => z.string().max(max);

export const ALERT_SEVERITIES = ["warn", "crit", "stale"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const DETECTORS = ["threshold", "ewma", "cusum", "staleness"] as const;
export type Detector = (typeof DETECTORS)[number];

export const SCENARIOS = [
  "normal",
  "overheat",
  "degradation",
  "disconnection",
  "recoverable_failure",
] as const;
export type ScenarioName = (typeof SCENARIOS)[number];

export const ASSERTABLE_STATES = ["maintenance", "failed", "nominal"] as const;
export const WORKFLOWS = ["maintenance_workorder"] as const;
export const TRIGGER_PRIORITIES = ["normal", "high", "critical"] as const;

function def(d: EventDefinition): EventDefinition {
  return d;
}

// Zod payload types with optional keys are not assignable to Payload; parsed payloads never hold undefined.
const asPayload = (s: z.ZodType): z.ZodType<Payload> => s as unknown as z.ZodType<Payload>;

export const ENTITY_EVENTS = [
  def({
    type: "twin.entity.defined",
    aggregate: "twin_entity",
    current: 1,
    schemas: { 1: asPayload(EntityDefinitionSchema.extend({ at }).strict()) },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.entity.updated",
    aggregate: "twin_entity",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            field: z.enum(UPDATABLE_FIELD_NAMES as [UpdatableField, ...UpdatableField[]]),
            value: z.unknown(),
            at,
          })
          .strict()
          .superRefine((p, ctx) => {
            const r = UPDATABLE_FIELDS[p.field].safeParse(p.value);
            if (!r.success)
              ctx.addIssue({
                code: "custom",
                message: `${p.field}: ${r.error.issues[0]?.message ?? "invalid"}`,
              });
          }),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.entity.placed",
    aggregate: "twin_entity",
    current: 1,
    schemas: {
      1: asPayload(z.object({ position: Vec3Schema, rotationDeg: RotationSchema, at }).strict()),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.entity.retired",
    aggregate: "twin_entity",
    current: 1,
    schemas: { 1: asPayload(z.object({ reason: note(300), at }).strict()) },
    roles: TWIN_OPERATORS,
  }),
];

export const RELATIONSHIP_EVENTS = [
  def({
    type: "twin.relationship.defined",
    aggregate: "twin_rel",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({ src: id, rel: z.enum(RELATIONS), dst: id, at })
          .strict()
          .refine((p) => p.src !== p.dst, "an entity cannot relate to itself"),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.relationship.removed",
    aggregate: "twin_rel",
    current: 1,
    schemas: { 1: asPayload(z.object({ at }).strict()) },
    roles: TWIN_OPERATORS,
  }),
];

export const SIM_EVENTS = [
  def({
    type: "twin.sim.configured",
    aggregate: "twin_sim",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            seed: z.number().int().min(0).max(0xffffffff),
            epochMs: TwinClockSchema,
            periodMs: z.number().int().min(100).max(3_600_000),
            at,
          })
          .strict(),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.sim.scenario.scheduled",
    aggregate: "twin_scenario",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            simId: id,
            scenario: z.enum(SCENARIOS),
            targetId: id,
            startTick: z.number().int().min(0),
            durationTicks: z.number().int().min(1).max(1_000_000),
            note: note(300),
            at,
          })
          .strict(),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.sim.scenario.cancelled",
    aggregate: "twin_scenario",
    current: 1,
    schemas: { 1: asPayload(z.object({ atTick: z.number().int().min(0), at }).strict()) },
    roles: TWIN_OPERATORS,
  }),
];

export const ALERT_EVENTS = [
  def({
    type: "twin.alert.raised",
    aggregate: "twin_alert",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            ruleId: id,
            entityId: id,
            streamId: id,
            metric: z.string().max(40),
            severity: z.enum(ALERT_SEVERITIES),
            detector: z.enum(DETECTORS),
            value: z.number().int().nullable(),
            threshold: z.number().int().nullable(),
            windowStart: TwinClockSchema,
            detail: note(300),
            simulated: z.boolean(),
            at,
          })
          .strict(),
      ),
    },
    roles: TWIN_OBSERVERS,
  }),
  def({
    type: "twin.alert.cleared",
    aggregate: "twin_alert",
    current: 1,
    schemas: {
      1: asPayload(
        z.object({ value: z.number().int().nullable(), simulated: z.boolean(), at }).strict(),
      ),
    },
    roles: TWIN_OBSERVERS,
  }),
  def({
    type: "twin.alert.acknowledged",
    aggregate: "twin_alert",
    current: 1,
    schemas: { 1: asPayload(z.object({ note: note(500), at }).strict()) },
    roles: TWIN_OBSERVERS,
  }),
];

export const STATE_EVENTS = [
  def({
    type: "twin.state.asserted",
    aggregate: "twin_entity",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            state: z.enum(ASSERTABLE_STATES),
            reason: z.string().trim().min(3).max(300),
            expiresAt: TwinClockSchema,
            at,
          })
          .strict()
          .refine((p) => p.expiresAt > p.at, "expiry must be after the assertion"),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.state.assertion.cleared",
    aggregate: "twin_entity",
    current: 1,
    schemas: { 1: asPayload(z.object({ reason: note(300), at }).strict()) },
    roles: TWIN_OPERATORS,
  }),
];

export const TRIGGER_EVENTS = [
  def({
    type: "twin.trigger.proposed",
    aggregate: "twin_trigger",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            alertKey: z.string().regex(/^[0-9a-f]{64}$/),
            entityId: id,
            workflow: z.enum(WORKFLOWS),
            title: z.string().min(1).max(200),
            priority: z.enum(TRIGGER_PRIORITIES),
            rationale: note(600),
            simulated: z.boolean(),
            at,
          })
          .strict(),
      ),
    },
    roles: TWIN_OBSERVERS,
  }),
  def({
    type: "twin.trigger.decided",
    aggregate: "twin_trigger",
    current: 1,
    schemas: {
      1: asPayload(
        z.object({ decision: z.enum(["approve", "reject"]), note: note(500), at }).strict(),
      ),
    },
    // Human approval gate (AGENTS.md rule 14): operators only, never automation.
    roles: TWIN_OPERATORS,
  }),
  def({
    type: "twin.trigger.executed",
    aggregate: "twin_trigger",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            effect: z.object({ type: z.literal("workorder"), id }).strict(),
            at,
          })
          .strict(),
      ),
    },
    roles: TWIN_OPERATORS,
  }),
];

export const TWIN_EVENTS: readonly EventDefinition[] = [
  ...ENTITY_EVENTS,
  ...RELATIONSHIP_EVENTS,
  ...SIM_EVENTS,
  ...ALERT_EVENTS,
  ...STATE_EVENTS,
  ...TRIGGER_EVENTS,
];
export const TWIN_EVENT_TYPES: readonly string[] = TWIN_EVENTS.map((d) => d.type);

export const relationshipId = (src: string, rel: string, dst: string): string =>
  `${rel}:${src}:${dst}`;
