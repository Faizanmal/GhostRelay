/**
 * FieldOps event catalog (docs/api/events-catalog.md, section "FieldOps v1"). Payloads hold only safe
 * integers, strings, booleans, null, arrays and objects. Days are integers YYYYMMDD.
 */
import { z } from "zod";
import {
  ASSET_EVENTS,
  EventRegistry,
  IdentifierSchema,
  INCIDENT_EVENTS,
  INSPECTION_EVENTS,
  TASK_EVENTS,
  TASK_PRIORITIES,
  WORKSPACE_EVENTS,
  type EventDefinition,
  type Payload,
  type Role,
} from "@ghostrelay/kernel/core";
import { isDay } from "./days";

export const OPERATORS: readonly Role[] = ["owner", "admin", "operator"];
export const FIELD: readonly Role[] = ["owner", "admin", "operator", "field"];
const hasAny = (roles: ReadonlySet<Role>, allowed: readonly Role[]) =>
  allowed.some((r) => roles.has(r));

const id = IdentifierSchema;
const text = (max: number) => z.string().min(1).max(max);
const freeText = (max: number) => z.string().max(max);
export const DaySchema = z.number().int().refine(isDay, "expected a calendar day YYYYMMDD");
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const PRIORITIES = TASK_PRIORITIES;
export type Priority = (typeof PRIORITIES)[number];

export const PASSPORT_FIELDS = [
  "serial",
  "manufacturer",
  "model",
  "installedOn",
  "warrantyUntil",
  "location",
  "notes",
  "criticality",
] as const;
export type PassportField = (typeof PASSPORT_FIELDS)[number];
export const CRITICALITIES = ["low", "medium", "high", "critical"] as const;
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;

export const WORKORDER_STATES = [
  "open",
  "in_progress",
  "on_hold",
  "completed",
  "approved",
  "closed",
  "cancelled",
] as const;
export type WorkOrderState = (typeof WORKORDER_STATES)[number];
/** Allowed transitions by `workorder.status.changed` (approval decisions are separate events). */
export const WORKORDER_TRANSITIONS: Readonly<Record<WorkOrderState, readonly WorkOrderState[]>> = {
  open: ["in_progress", "on_hold", "cancelled"],
  in_progress: ["on_hold", "completed", "cancelled"],
  on_hold: ["in_progress", "cancelled"],
  completed: ["in_progress", "closed"],
  approved: ["closed"],
  closed: [],
  cancelled: [],
};

export const TARGET_TYPES = [
  "asset",
  "workorder",
  "task",
  "inspection",
  "incident",
  "handover",
] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
export const TargetSchema = z.object({ type: z.enum(TARGET_TYPES), id }).strict();
export type Target = z.infer<typeof TargetSchema>;
export const targetKey = (t: { type: string; id: string }): string => `${t.type}:${t.id}`;

export const ITEM_KINDS = ["check", "number", "text", "choice"] as const;
export const TemplateItemSchema = z
  .object({
    itemId: id,
    label: text(200),
    kind: z.enum(ITEM_KINDS),
    required: z.boolean(),
    options: z.array(text(80)).min(2).max(12).optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.kind === "choice" && !item.options)
      ctx.addIssue({ code: "custom", message: "choice items need options" });
    if (item.kind !== "choice" && item.options)
      ctx.addIssue({ code: "custom", message: "only choice items have options" });
    if (item.kind !== "number" && (item.min !== undefined || item.max !== undefined))
      ctx.addIssue({ code: "custom", message: "only number items have min/max" });
    if (item.min !== undefined && item.max !== undefined && item.min > item.max)
      ctx.addIssue({ code: "custom", message: "min > max" });
  });
export type TemplateItem = z.infer<typeof TemplateItemSchema>;

export const SHIFTS = ["day", "evening", "night"] as const;
export const OPEN_ITEM_TYPES = ["workorder", "task", "incident", "inspection"] as const;
export const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;

function def(d: EventDefinition): EventDefinition {
  return d;
}

/** Answer value checked against the checklist item (used by the projector and the command layer). */
export function answerProblem(item: TemplateItem, value: unknown): string | null {
  switch (item.kind) {
    case "check":
      return typeof value === "boolean" ? null : "expected yes/no";
    case "number":
      if (typeof value !== "number" || !Number.isSafeInteger(value))
        return "expected a whole number";
      if (item.min !== undefined && value < item.min) return `below minimum ${String(item.min)}`;
      if (item.max !== undefined && value > item.max) return `above maximum ${String(item.max)}`;
      return null;
    case "text":
      return typeof value === "string" && value.trim().length > 0 ? null : "expected text";
    case "choice":
      return typeof value === "string" && (item.options ?? []).includes(value)
        ? null
        : "not one of the options";
  }
}

// ------------------------------------------------------------------ replaced kernel definitions

const kernelTaskCreated = TASK_EVENTS.find((d) => d.type === "task.created");
const kernelInspectionScheduled = INSPECTION_EVENTS.find((d) => d.type === "inspection.scheduled");
if (!kernelTaskCreated || !kernelInspectionScheduled)
  throw new Error("kernel event catalog changed: task.created / inspection.scheduled missing");

const TaskCreatedV3 = z
  .object({
    title: text(200),
    siteId: id,
    assetId: id.nullable(),
    priority: z.enum(TASK_PRIORITIES),
    workOrderId: id.nullable(),
    dueDay: DaySchema.nullable(),
  })
  .strict();

/** task.created v3: optional work order and due day. v1 -> v2 is the kernel's upcaster. */
export const TASK_CREATED_V3 = def({
  ...kernelTaskCreated,
  current: 3,
  schemas: { ...kernelTaskCreated.schemas, 3: TaskCreatedV3 },
  upcasters: {
    ...kernelTaskCreated.upcasters,
    2: (p: Payload) => ({ ...p, workOrderId: null, dueDay: null }),
  },
});

const InspectionScheduledV2 = z
  .object({
    assetId: id,
    title: text(200),
    templateId: id.nullable(),
    templateVersion: z.number().int().min(1).nullable(),
    dueDay: DaySchema.nullable(),
  })
  .strict()
  .refine(
    (p) => (p.templateId === null) === (p.templateVersion === null),
    "templateId and templateVersion go together",
  );

export const INSPECTION_SCHEDULED_V2 = def({
  ...kernelInspectionScheduled,
  current: 2,
  schemas: { ...kernelInspectionScheduled.schemas, 2: InspectionScheduledV2 },
  upcasters: {
    1: (p: Payload) => ({ ...p, templateId: null, templateVersion: null, dueDay: null }),
  },
});

// ------------------------------------------------------------------ FieldOps events

export const PASSPORT_EVENTS = [
  def({
    type: "asset.passport.updated",
    aggregate: "asset",
    current: 1,
    schemas: {
      1: z
        .object({ field: z.enum(PASSPORT_FIELDS), value: freeText(500) })
        .strict()
        .superRefine((p, ctx) => {
          if (
            (p.field === "installedOn" || p.field === "warrantyUntil") &&
            p.value !== "" &&
            !DATE_TEXT.test(p.value)
          )
            ctx.addIssue({ code: "custom", message: "dates are YYYY-MM-DD" });
          if (
            p.field === "criticality" &&
            p.value !== "" &&
            !(CRITICALITIES as readonly string[]).includes(p.value)
          )
            ctx.addIssue({ code: "custom", message: "unknown criticality" });
        }),
    },
    roles: OPERATORS,
  }),
];

export const WORKORDER_EVENTS = [
  def({
    type: "workorder.created",
    aggregate: "workorder",
    current: 1,
    schemas: {
      1: z
        .object({
          title: text(200),
          description: freeText(4000),
          priority: z.enum(PRIORITIES),
          assetId: id.nullable(),
          siteId: id,
          dueDay: DaySchema.nullable(),
          requiresApproval: z.boolean(),
          origin: z
            .object({ type: z.enum(["incident", "inspection"]), id })
            .strict()
            .nullable(),
        })
        .strict(),
    },
    roles: OPERATORS,
  }),
  def({
    type: "workorder.assigned",
    aggregate: "workorder",
    current: 1,
    schemas: { 1: z.object({ assignee: id.nullable(), teamId: id.nullable() }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "workorder.priority.changed",
    aggregate: "workorder",
    current: 1,
    schemas: { 1: z.object({ priority: z.enum(PRIORITIES) }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "workorder.rescheduled",
    aggregate: "workorder",
    current: 1,
    schemas: { 1: z.object({ dueDay: DaySchema.nullable() }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "workorder.status.changed",
    aggregate: "workorder",
    current: 1,
    schemas: {
      1: z
        .object({
          from: z.enum(WORKORDER_STATES),
          to: z.enum(WORKORDER_STATES),
          note: freeText(1000),
        })
        .strict(),
    },
    roles: FIELD,
    // Cancelling and closing are supervisory decisions.
    allow: (p, roles) =>
      !["cancelled", "closed"].includes(p["to"] as string) || hasAny(roles, OPERATORS),
  }),
  def({
    type: "workorder.approval.decided",
    aggregate: "workorder",
    current: 1,
    schemas: {
      1: z.object({ decision: z.enum(["approve", "reject"]), note: freeText(1000) }).strict(),
    },
    roles: OPERATORS,
  }),
];

export const TEMPLATE_EVENTS = [
  def({
    type: "inspection.template.defined",
    aggregate: "template",
    current: 1,
    schemas: {
      1: z
        .object({
          version: z.number().int().min(1).max(100_000),
          name: text(120),
          assetKind: text(60).nullable(),
          everyDays: z.number().int().min(0).max(366),
          items: z.array(TemplateItemSchema).min(1).max(50),
        })
        .strict()
        .refine(
          (p) => new Set(p.items.map((i) => i.itemId)).size === p.items.length,
          "item ids must be unique",
        ) as unknown as z.ZodType<Payload>,
      // Optional item fields are typed `T | undefined`, which CanonicalValue excludes; Zod omits absent keys,
      // so parsed payloads never contain undefined.
    },
    roles: OPERATORS,
  }),
];

export const INSPECTION_ANSWER_EVENTS = [
  def({
    type: "inspection.item.answered",
    aggregate: "inspection",
    current: 1,
    schemas: {
      1: z
        .object({
          itemId: id,
          value: z.union([z.boolean(), z.number().int(), freeText(500)]),
          note: freeText(500),
        })
        .strict(),
    },
    roles: FIELD,
  }),
];

export const HANDOVER_EVENTS = [
  def({
    type: "shift.handover.submitted",
    aggregate: "handover",
    current: 1,
    schemas: {
      1: z
        .object({
          shiftDay: DaySchema,
          shift: z.enum(SHIFTS),
          siteId: id,
          toTeamId: id.nullable(),
          summary: text(4000),
          openItems: z.array(z.object({ type: z.enum(OPEN_ITEM_TYPES), id }).strict()).max(100),
        })
        .strict(),
    },
    roles: FIELD,
  }),
  def({
    type: "shift.handover.acknowledged",
    aggregate: "handover",
    current: 1,
    schemas: { 1: z.object({ note: freeText(1000) }).strict() },
    roles: FIELD,
  }),
];

export const COMMENT_EVENTS = [
  def({
    type: "comment.added",
    aggregate: "comment",
    current: 1,
    schemas: { 1: z.object({ target: TargetSchema, text: text(2000) }).strict() },
    roles: FIELD,
  }),
];

export const EVIDENCE_EVENTS = [
  def({
    type: "evidence.attached",
    aggregate: "evidence",
    current: 1,
    schemas: {
      1: z
        .object({
          target: TargetSchema,
          sha256: hex64,
          size: z.number().int().min(1).max(MAX_EVIDENCE_BYTES),
          mime: z
            .string()
            .regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
            .max(100),
          name: text(200),
          note: freeText(500),
        })
        .strict(),
    },
    roles: FIELD,
  }),
];

export const TEAM_EVENTS = [
  def({
    type: "team.defined",
    aggregate: "team",
    current: 1,
    schemas: { 1: z.object({ name: text(120), siteId: id.nullable() }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "team.member.added",
    aggregate: "team",
    current: 1,
    schemas: { 1: z.object({ member: id }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "team.member.removed",
    aggregate: "team",
    current: 1,
    schemas: { 1: z.object({ member: id }).strict() },
    roles: OPERATORS,
  }),
];

export const FIELDOPS_EVENTS: readonly EventDefinition[] = [
  ...PASSPORT_EVENTS,
  ...WORKORDER_EVENTS,
  ...TEMPLATE_EVENTS,
  ...INSPECTION_ANSWER_EVENTS,
  ...HANDOVER_EVENTS,
  ...COMMENT_EVENTS,
  ...EVIDENCE_EVENTS,
  ...TEAM_EVENTS,
];

/** Kernel catalog with task.created v3 and inspection.scheduled v2, plus every FieldOps event. */
export function fieldOpsRegistry(): EventRegistry {
  const replaced = new Set(["task.created", "inspection.scheduled"]);
  return new EventRegistry().register(
    ...WORKSPACE_EVENTS,
    ...ASSET_EVENTS,
    ...TASK_EVENTS.filter((d) => !replaced.has(d.type)),
    TASK_CREATED_V3,
    ...INSPECTION_EVENTS.filter((d) => !replaced.has(d.type)),
    INSPECTION_SCHEDULED_V2,
    ...INCIDENT_EVENTS,
    ...FIELDOPS_EVENTS,
  );
}
