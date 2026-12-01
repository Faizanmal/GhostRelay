/**
 * Event catalog for the kernel's built-in aggregates: operational workspaces, assets, tasks, inspections
 * and incidents. Payloads hold only safe integers, strings, booleans, null, arrays and objects (no floats).
 * Catalog documentation: docs/api/events-catalog.md (section "Ghost Kernel v1").
 */
import { z } from "zod";
import { IdentifierSchema } from "../envelope";
import { EventRegistry, ROLES, type EventDefinition, type Role } from "../registry";

const text = (max: number) => z.string().min(1).max(max);
const id = IdentifierSchema;
const deviceKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const MANAGERS: readonly Role[] = ["owner", "admin"];
const OPERATORS: readonly Role[] = ["owner", "admin", "operator"];
const FIELD: readonly Role[] = ["owner", "admin", "operator", "field"];
const hasAny = (roles: ReadonlySet<Role>, allowed: readonly Role[]) =>
  allowed.some((r) => roles.has(r));

export const ASSET_STATUSES = ["operational", "degraded", "out_of_service"] as const;
export const TASK_STATES = [
  "open",
  "assigned",
  "in_progress",
  "blocked",
  "done",
  "verified",
  "cancelled",
] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "critical"] as const;
export const INSPECTION_RESULTS = ["pass", "conditional", "fail"] as const;
export const INCIDENT_STATES = [
  "declared",
  "acknowledged",
  "mitigating",
  "resolved",
  "closed",
] as const;

function def(d: EventDefinition): EventDefinition {
  return d;
}

// ------------------------------------------------------------------ workspace (operational workspace + authority)

export const WORKSPACE_EVENTS = [
  def({
    type: "workspace.created",
    aggregate: "workspace",
    current: 1,
    schemas: { 1: z.object({ name: text(120) }).strict() },
    roles: ["owner"], // only trust anchors (checked by the authority model)
  }),
  def({
    type: "workspace.renamed",
    aggregate: "workspace",
    current: 1,
    schemas: { 1: z.object({ name: text(120) }).strict() },
    roles: MANAGERS,
  }),
  def({
    type: "workspace.device.admitted",
    aggregate: "workspace",
    current: 1,
    schemas: {
      1: z
        .object({
          device: deviceKey,
          actor: id,
          roles: z.array(z.enum(ROLES)).min(1).max(6),
          label: text(80),
        })
        .strict(),
    },
    roles: MANAGERS,
    // Only owners can admit owners (mirrors hub RBAC, ADR 0020). The agent role is exclusive (ADR 0027): an AI
    // principal never also holds a human role, so it cannot gain approval or management rights.
    allow: (p, roles) => {
      const granted = p["roles"] as string[];
      if (granted.includes("agent") && granted.length !== 1) return false;
      return !granted.includes("owner") || roles.has("owner");
    },
  }),
  def({
    type: "workspace.device.removed",
    aggregate: "workspace",
    current: 1,
    schemas: { 1: z.object({ device: deviceKey, reason: z.string().max(300) }).strict() },
    roles: MANAGERS,
  }),
  def({
    type: "workspace.site.defined",
    aggregate: "workspace",
    current: 1,
    schemas: { 1: z.object({ siteId: id, name: text(120) }).strict() },
    roles: OPERATORS,
  }),
];

// ------------------------------------------------------------------ assets

export const ASSET_EVENTS = [
  def({
    type: "asset.registered",
    aggregate: "asset",
    current: 1,
    schemas: { 1: z.object({ name: text(120), kind: text(60), siteId: id }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "asset.renamed",
    aggregate: "asset",
    current: 1,
    schemas: { 1: z.object({ name: text(120) }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "asset.relocated",
    aggregate: "asset",
    current: 1,
    schemas: { 1: z.object({ siteId: id }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "asset.status.set",
    aggregate: "asset",
    current: 1,
    schemas: {
      1: z.object({ status: z.enum(ASSET_STATUSES), reason: z.string().max(300) }).strict(),
    },
    roles: FIELD,
    // Anyone in the field may take an asset out of service (lockout); restoring it needs an operator.
    allow: (p, roles) => p["status"] !== "operational" || hasAny(roles, OPERATORS),
  }),
  def({
    type: "asset.retired",
    aggregate: "asset",
    current: 1,
    schemas: { 1: z.object({ reason: z.string().max(300) }).strict() },
    roles: MANAGERS,
  }),
];

// ------------------------------------------------------------------ tasks

const TaskCreatedV1 = z.object({ title: text(200), site: id }).strict();
const TaskCreatedV2 = z
  .object({
    title: text(200),
    siteId: id,
    assetId: id.nullable(),
    priority: z.enum(TASK_PRIORITIES),
  })
  .strict();

export const TASK_EVENTS = [
  def({
    type: "task.created",
    aggregate: "task",
    current: 2,
    schemas: { 1: TaskCreatedV1, 2: TaskCreatedV2 },
    // v1 -> v2: `site` renamed to `siteId`, asset link and priority added (defaults are explicit, not guessed).
    upcasters: {
      1: (p) => ({
        title: p["title"] ?? "",
        siteId: p["site"] ?? "",
        assetId: null,
        priority: "normal",
      }),
    },
    roles: OPERATORS,
  }),
  def({
    type: "task.assigned",
    aggregate: "task",
    current: 1,
    schemas: { 1: z.object({ assignee: id }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "task.status.changed",
    aggregate: "task",
    current: 1,
    schemas: {
      1: z
        .object({ from: z.enum(TASK_STATES), to: z.enum(TASK_STATES), note: z.string().max(500) })
        .strict(),
    },
    roles: FIELD,
    // Verification and cancellation are supervisory decisions.
    allow: (p, roles) =>
      !["verified", "cancelled"].includes(p["to"] as string) || hasAny(roles, OPERATORS),
  }),
  def({
    type: "task.checklist.completed",
    aggregate: "task",
    current: 1,
    schemas: { 1: z.object({ itemId: id, label: text(200) }).strict() },
    roles: FIELD,
  }),
];

// ------------------------------------------------------------------ inspections

export const INSPECTION_EVENTS = [
  def({
    type: "inspection.scheduled",
    aggregate: "inspection",
    current: 1,
    schemas: { 1: z.object({ assetId: id, title: text(200) }).strict() },
    roles: OPERATORS,
  }),
  def({
    type: "inspection.finding.recorded",
    aggregate: "inspection",
    current: 1,
    schemas: {
      1: z
        .object({ findingId: id, severity: z.number().int().min(1).max(5), text: text(1000) })
        .strict(),
    },
    roles: FIELD,
  }),
  def({
    type: "inspection.result.decided",
    aggregate: "inspection",
    current: 1,
    schemas: {
      1: z.object({ result: z.enum(INSPECTION_RESULTS), basis: z.string().max(500) }).strict(),
    },
    roles: OPERATORS,
  }),
  def({
    type: "inspection.closed",
    aggregate: "inspection",
    current: 1,
    schemas: { 1: z.object({}).strict() },
    roles: OPERATORS,
  }),
];

// ------------------------------------------------------------------ incidents

export const INCIDENT_EVENTS = [
  def({
    type: "incident.declared",
    aggregate: "incident",
    current: 1,
    schemas: {
      1: z
        .object({
          title: text(200),
          severity: z.number().int().min(1).max(5),
          assetId: id.nullable(),
        })
        .strict(),
    },
    roles: FIELD,
  }),
  def({
    type: "incident.severity.changed",
    aggregate: "incident",
    current: 1,
    schemas: { 1: z.object({ severity: z.number().int().min(1).max(5) }).strict() },
    roles: FIELD,
  }),
  def({
    type: "incident.state.changed",
    aggregate: "incident",
    current: 1,
    schemas: {
      1: z.object({ from: z.enum(INCIDENT_STATES), to: z.enum(INCIDENT_STATES) }).strict(),
    },
    roles: FIELD,
    allow: (p, roles) =>
      !["resolved", "closed"].includes(p["to"] as string) || hasAny(roles, OPERATORS),
  }),
  def({
    type: "incident.note.added",
    aggregate: "incident",
    current: 1,
    schemas: { 1: z.object({ noteId: id, text: text(2000) }).strict() },
    roles: FIELD,
  }),
];

export function defaultRegistry(): EventRegistry {
  return new EventRegistry().register(
    ...WORKSPACE_EVENTS,
    ...ASSET_EVENTS,
    ...TASK_EVENTS,
    ...INSPECTION_EVENTS,
    ...INCIDENT_EVENTS,
  );
}
