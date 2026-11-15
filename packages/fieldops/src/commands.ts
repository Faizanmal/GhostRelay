/**
 * FieldOps command API (docs/api/fieldops.md). Every command is validated with Zod, checked against the local
 * projection (preconditions the ledger cannot express, e.g. separation of duties before signing, required
 * checklist answers, open tasks) and appended as signed kernel events. Works offline.
 */
import { z } from "zod";
import {
  ASSET_STATUSES,
  IdentifierSchema,
  INCIDENT_STATES,
  INSPECTION_RESULTS,
  TASK_STATES,
  asText,
  sha256Hex,
  type Kernel,
  type Payload,
  type Role,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import { separationOfDuties } from "@ghostrelay/trustvault";
import {
  CRITICALITIES,
  DaySchema,
  MAX_EVIDENCE_BYTES,
  OPEN_ITEM_TYPES,
  OPERATORS,
  PASSPORT_FIELDS,
  PRIORITIES,
  SHIFTS,
  TargetSchema,
  TemplateItemSchema,
  WORKORDER_STATES,
  WORKORDER_TRANSITIONS,
  answerProblem,
  type Target,
  type TemplateItem,
  type WorkOrderState,
} from "./events";
import { versionContent } from "./projector";

// ------------------------------------------------------------------ ports and errors

/** File storage port. RelayNet's MemoryBlobStore / DexieBlobStore / FileBlobStore satisfy it. */
export interface EvidenceStore {
  has(hash: string): Promise<boolean>;
  get(hash: string): Promise<Uint8Array | null>;
  put(hash: string, bytes: Uint8Array, mime?: string): Promise<void>;
  meta?(hash: string): Promise<{ sentTo: string[] } | null>;
}

export interface FieldOpsContext {
  kernel: Kernel;
  /** Local device and actor (the signer the kernel was opened with). */
  deviceId: string;
  actor: string;
  evidence?: EvidenceStore;
  newId?: (prefix: string) => string;
}

export type FieldOpsErrorCode =
  "ValidationError" | "NotFound" | "PreconditionFailed" | "SeparationOfDuties";

export class FieldOpsError extends Error {
  override readonly name = "FieldOpsError";
  constructor(
    readonly code: FieldOpsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${[...bytes]
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 12)}`;
}

// ------------------------------------------------------------------ command schema

const id = IdentifierSchema;
const text = (max: number) => z.string().trim().min(1).max(max);
const freeText = (max: number) => z.string().max(max);

export const CommandSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("site.define"), siteId: id.optional(), name: text(120) }).strict(),
  z
    .object({
      op: z.literal("asset.register"),
      assetId: id.optional(),
      name: text(120),
      kind: text(60),
      siteId: id,
    })
    .strict(),
  z.object({ op: z.literal("asset.rename"), assetId: id, name: text(120) }).strict(),
  z.object({ op: z.literal("asset.relocate"), assetId: id, siteId: id }).strict(),
  z
    .object({
      op: z.literal("asset.setStatus"),
      assetId: id,
      status: z.enum(ASSET_STATUSES),
      reason: freeText(300),
    })
    .strict(),
  z.object({ op: z.literal("asset.retire"), assetId: id, reason: freeText(300) }).strict(),
  z
    .object({
      op: z.literal("passport.update"),
      assetId: id,
      field: z.enum(PASSPORT_FIELDS),
      value: freeText(500),
    })
    .strict(),
  z
    .object({
      op: z.literal("template.define"),
      templateId: id.optional(),
      name: text(120),
      assetKind: text(60).nullable(),
      everyDays: z.number().int().min(0).max(366),
      items: z.array(TemplateItemSchema).min(1).max(50),
    })
    .strict(),
  z
    .object({
      op: z.literal("inspection.schedule"),
      inspectionId: id.optional(),
      assetId: id,
      title: text(200).optional(),
      templateId: id.nullable(),
      dueDay: DaySchema.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal("inspection.answer"),
      inspectionId: id,
      itemId: id,
      value: z.union([z.boolean(), z.number().int(), freeText(500)]),
      note: freeText(500).default(""),
    })
    .strict(),
  z
    .object({
      op: z.literal("inspection.finding"),
      inspectionId: id,
      findingId: id.optional(),
      severity: z.number().int().min(1).max(5),
      text: text(1000),
    })
    .strict(),
  z
    .object({
      op: z.literal("inspection.decide"),
      inspectionId: id,
      result: z.enum(INSPECTION_RESULTS),
      basis: freeText(500),
    })
    .strict(),
  z.object({ op: z.literal("inspection.close"), inspectionId: id }).strict(),
  z
    .object({
      op: z.literal("incident.declare"),
      incidentId: id.optional(),
      title: text(200),
      severity: z.number().int().min(1).max(5),
      assetId: id.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal("incident.severity"),
      incidentId: id,
      severity: z.number().int().min(1).max(5),
    })
    .strict(),
  z
    .object({ op: z.literal("incident.transition"), incidentId: id, to: z.enum(INCIDENT_STATES) })
    .strict(),
  z.object({ op: z.literal("incident.note"), incidentId: id, text: text(2000) }).strict(),
  z
    .object({
      op: z.literal("workorder.create"),
      workOrderId: id.optional(),
      title: text(200),
      description: freeText(4000).default(""),
      priority: z.enum(PRIORITIES),
      assetId: id.nullable(),
      siteId: id.optional(),
      dueDay: DaySchema.nullable(),
      requiresApproval: z.boolean(),
      origin: z
        .object({ type: z.enum(["incident", "inspection"]), id })
        .strict()
        .nullable()
        .default(null),
    })
    .strict(),
  z
    .object({
      op: z.literal("workorder.assign"),
      workOrderId: id,
      assignee: id.nullable(),
      teamId: id.nullable(),
    })
    .strict(),
  z
    .object({ op: z.literal("workorder.priority"), workOrderId: id, priority: z.enum(PRIORITIES) })
    .strict(),
  z
    .object({
      op: z.literal("workorder.reschedule"),
      workOrderId: id,
      dueDay: DaySchema.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal("workorder.transition"),
      workOrderId: id,
      to: z.enum(WORKORDER_STATES),
      note: freeText(1000).default(""),
    })
    .strict(),
  z
    .object({
      op: z.literal("workorder.decide"),
      workOrderId: id,
      decision: z.enum(["approve", "reject"]),
      note: freeText(1000).default(""),
    })
    .strict(),
  z
    .object({
      op: z.literal("task.create"),
      taskId: id.optional(),
      title: text(200),
      siteId: id.optional(),
      assetId: id.nullable().default(null),
      priority: z.enum(PRIORITIES).default("normal"),
      workOrderId: id.nullable().default(null),
      dueDay: DaySchema.nullable().default(null),
    })
    .strict(),
  z.object({ op: z.literal("task.assign"), taskId: id, assignee: id }).strict(),
  z
    .object({
      op: z.literal("task.transition"),
      taskId: id,
      to: z.enum(TASK_STATES),
      note: freeText(500).default(""),
    })
    .strict(),
  z.object({ op: z.literal("task.check"), taskId: id, itemId: id, label: text(200) }).strict(),
  z
    .object({
      op: z.literal("handover.submit"),
      handoverId: id.optional(),
      shiftDay: DaySchema,
      shift: z.enum(SHIFTS),
      siteId: id,
      toTeamId: id.nullable(),
      summary: text(4000),
      openItems: z.array(z.object({ type: z.enum(OPEN_ITEM_TYPES), id }).strict()).max(100),
    })
    .strict(),
  z
    .object({
      op: z.literal("handover.acknowledge"),
      handoverId: id,
      note: freeText(1000).default(""),
    })
    .strict(),
  z.object({ op: z.literal("comment.add"), target: TargetSchema, text: text(2000) }).strict(),
  z
    .object({
      op: z.literal("evidence.attach"),
      target: TargetSchema,
      bytes: z.instanceof(Uint8Array),
      name: text(200),
      mime: z
        .string()
        .regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
        .max(100),
      note: freeText(500).default(""),
    })
    .strict(),
  z
    .object({
      op: z.literal("team.define"),
      teamId: id.optional(),
      name: text(120),
      siteId: id.nullable(),
    })
    .strict(),
  z.object({ op: z.literal("team.addMember"), teamId: id, member: id }).strict(),
  z.object({ op: z.literal("team.removeMember"), teamId: id, member: id }).strict(),
]);

export type Command = z.input<typeof CommandSchema>;
type Parsed = z.output<typeof CommandSchema>;
export type CommandOp = Command["op"];

export interface CommandResult {
  /** The primary record the command created or changed. */
  id: string;
  events: SignedEvent[];
}

// ------------------------------------------------------------------ helpers

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null)
    throw new FieldOpsError("NotFound", `${what} not found`);
  return value;
}

function fail(message: string): never {
  throw new FieldOpsError("PreconditionFailed", message);
}

const TASK_FINISHED = new Set(["done", "verified", "cancelled"]);

/** Tasks linked to a work order (from the FieldOps task metadata). */
export function workOrderTaskIds(kernel: Kernel, workOrderId: string): string[] {
  return kernel
    .rows("fo_task_meta")
    .filter((r) => r["workOrderId"] === workOrderId)
    .map((r) => r.id)
    .sort();
}

export function targetExists(kernel: Kernel, t: Target): boolean {
  const table = {
    asset: "rm_assets",
    workorder: "fo_workorders",
    task: "rm_tasks",
    inspection: "rm_inspections",
    incident: "rm_incidents",
    handover: "fo_handovers",
  }[t.type];
  return kernel.get(table, t.id) !== undefined;
}

export function knownActors(kernel: Kernel): string[] {
  return [
    ...new Set(
      kernel
        .rows("rm_devices")
        .filter((d) => d["state"] !== "removed")
        .map((d) => asText(d["actor"])),
    ),
  ]
    .filter(Boolean)
    .sort();
}

export function teamsOf(kernel: Kernel, actor: string): string[] {
  return kernel
    .rows("fo_teams")
    .filter((t) => (t["memberList"] as string[]).includes(actor))
    .map((t) => t.id)
    .sort();
}

function rolesOf(ctx: FieldOpsContext): ReadonlySet<Role> {
  return ctx.kernel.memberRoles(ctx.deviceId, ctx.actor);
}

const isOperator = (roles: ReadonlySet<Role>) => OPERATORS.some((r) => roles.has(r));

// ------------------------------------------------------------------ execute

export async function execute(ctx: FieldOpsContext, command: Command): Promise<CommandResult> {
  const parsed = CommandSchema.safeParse(command);
  if (!parsed.success) {
    throw new FieldOpsError(
      "ValidationError",
      parsed.error.issues.map((i) => `${i.path.join(".") || "command"}: ${i.message}`).join("; "),
    );
  }
  return run(ctx, parsed.data);
}

async function run(ctx: FieldOpsContext, c: Parsed): Promise<CommandResult> {
  const k = ctx.kernel;
  const mk = ctx.newId ?? newId;
  const events: SignedEvent[] = [];
  const emit = async (type: string, aggregate: { type: string; id: string }, payload: Payload) => {
    events.push(await k.append({ type, aggregate, payload }));
  };
  const ws = { type: "workspace", id: k.workspaceId };
  const asset = (assetId: string) => {
    const row = must(k.get("rm_assets", assetId), `asset ${assetId}`);
    if (row["retired"] === true) fail(`asset ${assetId} is retired`);
    return row;
  };
  const wo = (workOrderId: string) =>
    must(k.get("fo_workorders", workOrderId), `work order ${workOrderId}`);

  switch (c.op) {
    case "site.define": {
      const siteId = c.siteId ?? mk("site");
      await emit("workspace.site.defined", ws, { siteId, name: c.name });
      return { id: siteId, events };
    }
    case "asset.register": {
      const assetId = c.assetId ?? mk("asset");
      if (k.get("rm_assets", assetId)) fail(`asset ${assetId} already exists`);
      must(k.get("rm_sites", c.siteId), `site ${c.siteId}`);
      await emit(
        "asset.registered",
        { type: "asset", id: assetId },
        { name: c.name, kind: c.kind, siteId: c.siteId },
      );
      return { id: assetId, events };
    }
    case "asset.rename":
      asset(c.assetId);
      await emit("asset.renamed", { type: "asset", id: c.assetId }, { name: c.name });
      return { id: c.assetId, events };
    case "asset.relocate":
      asset(c.assetId);
      must(k.get("rm_sites", c.siteId), `site ${c.siteId}`);
      await emit("asset.relocated", { type: "asset", id: c.assetId }, { siteId: c.siteId });
      return { id: c.assetId, events };
    case "asset.setStatus":
      asset(c.assetId);
      await emit(
        "asset.status.set",
        { type: "asset", id: c.assetId },
        { status: c.status, reason: c.reason },
      );
      return { id: c.assetId, events };
    case "asset.retire":
      asset(c.assetId);
      await emit("asset.retired", { type: "asset", id: c.assetId }, { reason: c.reason });
      return { id: c.assetId, events };
    case "passport.update": {
      asset(c.assetId);
      const value = c.value.trim();
      if (
        (c.field === "installedOn" || c.field === "warrantyUntil") &&
        value &&
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
      )
        fail("dates are YYYY-MM-DD");
      if (
        c.field === "criticality" &&
        value &&
        !(CRITICALITIES as readonly string[]).includes(value)
      )
        fail(`criticality is one of ${CRITICALITIES.join(", ")}`);
      await emit(
        "asset.passport.updated",
        { type: "asset", id: c.assetId },
        { field: c.field, value },
      );
      return { id: c.assetId, events };
    }
    case "template.define": {
      const templateId = c.templateId ?? mk("tpl");
      const latest = Number(k.get("fo_templates", templateId)?.["latest"] ?? 0);
      const items = c.items.map((i) =>
        Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)),
      ) as unknown as Payload[];
      await emit(
        "inspection.template.defined",
        { type: "template", id: templateId },
        {
          version: latest + 1,
          name: c.name,
          assetKind: c.assetKind,
          everyDays: c.everyDays,
          items,
        },
      );
      return { id: templateId, events };
    }
    case "inspection.schedule": {
      const a = asset(c.assetId);
      const inspectionId = c.inspectionId ?? mk("insp");
      let templateVersion: number | null = null;
      let title = c.title;
      if (c.templateId) {
        const t = must(k.get("fo_templates", c.templateId), `template ${c.templateId}`);
        templateVersion =
          (t["current"] as number | null) ??
          fail(
            "the template has no usable version (conflicting definitions); define a new version",
          );
        title ??= `${asText(t["name"])}: ${asText(a["name"])}`;
      }
      await emit(
        "inspection.scheduled",
        { type: "inspection", id: inspectionId },
        {
          assetId: c.assetId,
          title: title ?? `Inspection: ${asText(a["name"])}`,
          templateId: c.templateId,
          templateVersion,
          dueDay: c.dueDay,
        },
      );
      return { id: inspectionId, events };
    }
    case "inspection.answer": {
      const meta = must(
        k.get("fo_inspection_meta", c.inspectionId),
        `inspection ${c.inspectionId}`,
      );
      if (meta["state"] === "closed") fail("inspection is closed");
      const item = must(
        (meta["items"] as unknown as TemplateItem[]).find((i) => i.itemId === c.itemId),
        `checklist item ${c.itemId}`,
      );
      const problem = answerProblem(item, c.value);
      if (problem) throw new FieldOpsError("ValidationError", `${item.label}: ${problem}`);
      await emit(
        "inspection.item.answered",
        { type: "inspection", id: c.inspectionId },
        { itemId: c.itemId, value: c.value, note: c.note },
      );
      return { id: c.inspectionId, events };
    }
    case "inspection.finding": {
      const row = must(k.get("rm_inspections", c.inspectionId), `inspection ${c.inspectionId}`);
      if (row["state"] === "closed") fail("inspection is closed");
      await emit(
        "inspection.finding.recorded",
        { type: "inspection", id: c.inspectionId },
        { findingId: c.findingId ?? mk("finding"), severity: c.severity, text: c.text },
      );
      return { id: c.inspectionId, events };
    }
    case "inspection.decide": {
      const row = must(k.get("rm_inspections", c.inspectionId), `inspection ${c.inspectionId}`);
      if (row["state"] === "closed") fail("inspection is closed");
      await emit(
        "inspection.result.decided",
        { type: "inspection", id: c.inspectionId },
        { result: c.result, basis: c.basis },
      );
      return { id: c.inspectionId, events };
    }
    case "inspection.close": {
      const row = must(k.get("rm_inspections", c.inspectionId), `inspection ${c.inspectionId}`);
      const meta = k.get("fo_inspection_meta", c.inspectionId);
      if (row["state"] === "disputed")
        fail("the result is disputed; decide again with every candidate in view");
      if (row["state"] !== "decided") fail("decide a result before closing");
      const missing = (meta?.["missingRequired"] as string[] | undefined) ?? [];
      const conflicting = (meta?.["answerConflicts"] as string[] | undefined) ?? [];
      if (missing.length) fail(`required checklist items are unanswered: ${missing.join(", ")}`);
      if (conflicting.length)
        fail(
          `checklist answers conflict: ${conflicting.join(", ")}; answer again with both in view`,
        );
      await emit("inspection.closed", { type: "inspection", id: c.inspectionId }, {});
      return { id: c.inspectionId, events };
    }
    case "incident.declare": {
      if (c.assetId) asset(c.assetId);
      const incidentId = c.incidentId ?? mk("inc");
      await emit(
        "incident.declared",
        { type: "incident", id: incidentId },
        { title: c.title, severity: c.severity, assetId: c.assetId },
      );
      return { id: incidentId, events };
    }
    case "incident.severity":
      must(k.get("rm_incidents", c.incidentId), `incident ${c.incidentId}`);
      await emit(
        "incident.severity.changed",
        { type: "incident", id: c.incidentId },
        { severity: c.severity },
      );
      return { id: c.incidentId, events };
    case "incident.transition": {
      const row = must(k.get("rm_incidents", c.incidentId), `incident ${c.incidentId}`);
      await emit(
        "incident.state.changed",
        { type: "incident", id: c.incidentId },
        { from: asText(row["state"]), to: c.to },
      );
      return { id: c.incidentId, events };
    }
    case "incident.note":
      must(k.get("rm_incidents", c.incidentId), `incident ${c.incidentId}`);
      await emit(
        "incident.note.added",
        { type: "incident", id: c.incidentId },
        { noteId: mk("note"), text: c.text },
      );
      return { id: c.incidentId, events };
    case "workorder.create": {
      const workOrderId = c.workOrderId ?? mk("wo");
      if (k.get("fo_workorders", workOrderId)) fail(`work order ${workOrderId} already exists`);
      const a = c.assetId ? asset(c.assetId) : null;
      const siteId =
        c.siteId ?? (a ? asText(a["siteId"]) : undefined) ?? fail("a site is required");
      must(k.get("rm_sites", siteId), `site ${siteId}`);
      if (c.origin)
        must(
          k.get(c.origin.type === "incident" ? "rm_incidents" : "rm_inspections", c.origin.id),
          `${c.origin.type} ${c.origin.id}`,
        );
      await emit(
        "workorder.created",
        { type: "workorder", id: workOrderId },
        {
          title: c.title,
          description: c.description,
          priority: c.priority,
          assetId: c.assetId,
          siteId,
          dueDay: c.dueDay,
          requiresApproval: c.requiresApproval,
          origin: c.origin,
        },
      );
      return { id: workOrderId, events };
    }
    case "workorder.assign": {
      const row = wo(c.workOrderId);
      if (["closed", "cancelled"].includes(asText(row["status"])))
        fail(`work order is ${asText(row["status"])}`);
      if (c.assignee && !knownActors(k).includes(c.assignee))
        fail(`${c.assignee} is not a member of this workspace`);
      if (c.teamId) must(k.get("fo_teams", c.teamId), `team ${c.teamId}`);
      await emit(
        "workorder.assigned",
        { type: "workorder", id: c.workOrderId },
        { assignee: c.assignee, teamId: c.teamId },
      );
      return { id: c.workOrderId, events };
    }
    case "workorder.priority":
      wo(c.workOrderId);
      await emit(
        "workorder.priority.changed",
        { type: "workorder", id: c.workOrderId },
        { priority: c.priority },
      );
      return { id: c.workOrderId, events };
    case "workorder.reschedule":
      wo(c.workOrderId);
      await emit(
        "workorder.rescheduled",
        { type: "workorder", id: c.workOrderId },
        { dueDay: c.dueDay },
      );
      return { id: c.workOrderId, events };
    case "workorder.transition": {
      const row = wo(c.workOrderId);
      const from = asText(row["status"]) as WorkOrderState;
      if (!WORKORDER_TRANSITIONS[from].includes(c.to))
        fail(`a work order that is ${from} cannot move to ${c.to}`);
      if (from === "completed" && c.to === "closed" && row["requiresApproval"] === true)
        fail("this work order needs an approval before it can be closed");
      const roles = rolesOf(ctx);
      if (!isOperator(roles)) {
        // Assignment scope is a command-layer rule (the ledger authorizes by role only; see R10.3).
        const mine =
          row["assignee"] === ctx.actor ||
          (typeof row["teamId"] === "string" && teamsOf(k, ctx.actor).includes(row["teamId"]));
        if (!mine) fail("field users can only update work orders assigned to them or their team");
      }
      if (c.to === "completed") {
        const open = workOrderTaskIds(k, c.workOrderId).filter(
          (t) => !TASK_FINISHED.has(asText(k.get("rm_tasks", t)?.["status"])),
        );
        if (open.length) fail(`finish or cancel the open tasks first: ${open.join(", ")}`);
      }
      await emit(
        "workorder.status.changed",
        { type: "workorder", id: c.workOrderId },
        { from, to: c.to, note: c.note },
      );
      return { id: c.workOrderId, events };
    }
    case "workorder.decide": {
      const row = wo(c.workOrderId);
      if (row["status"] !== "completed")
        fail(
          `only completed work orders can be approved or rejected (this one is ${asText(row["status"])})`,
        );
      const sod = separationOfDuties(ctx.actor, [
        row["completedBy"] as string | null,
        row["assignee"] as string | null,
      ]);
      if (!sod.ok)
        throw new FieldOpsError("SeparationOfDuties", sod.reason ?? "separation of duties");
      await emit(
        "workorder.approval.decided",
        { type: "workorder", id: c.workOrderId },
        { decision: c.decision, note: c.note },
      );
      return { id: c.workOrderId, events };
    }
    case "task.create": {
      const taskId = c.taskId ?? mk("task");
      let siteId = c.siteId;
      let assetId = c.assetId;
      if (c.workOrderId) {
        const row = wo(c.workOrderId);
        if (["closed", "cancelled", "approved"].includes(asText(row["status"])))
          fail(`work order is ${asText(row["status"])}`);
        siteId ??= asText(row["siteId"]);
        assetId ??= (row["assetId"] as string | null) ?? null;
      }
      if (!siteId) fail("a site is required");
      await emit(
        "task.created",
        { type: "task", id: taskId },
        {
          title: c.title,
          siteId,
          assetId,
          priority: c.priority,
          workOrderId: c.workOrderId,
          dueDay: c.dueDay,
        },
      );
      return { id: taskId, events };
    }
    case "task.assign":
      must(k.get("rm_tasks", c.taskId), `task ${c.taskId}`);
      if (!knownActors(k).includes(c.assignee))
        fail(`${c.assignee} is not a member of this workspace`);
      await emit("task.assigned", { type: "task", id: c.taskId }, { assignee: c.assignee });
      return { id: c.taskId, events };
    case "task.transition": {
      const row = must(k.get("rm_tasks", c.taskId), `task ${c.taskId}`);
      await emit(
        "task.status.changed",
        { type: "task", id: c.taskId },
        { from: asText(row["status"]), to: c.to, note: c.note },
      );
      return { id: c.taskId, events };
    }
    case "task.check":
      must(k.get("rm_tasks", c.taskId), `task ${c.taskId}`);
      await emit(
        "task.checklist.completed",
        { type: "task", id: c.taskId },
        { itemId: c.itemId, label: c.label },
      );
      return { id: c.taskId, events };
    case "handover.submit": {
      const handoverId = c.handoverId ?? mk("ho");
      must(k.get("rm_sites", c.siteId), `site ${c.siteId}`);
      if (c.toTeamId) must(k.get("fo_teams", c.toTeamId), `team ${c.toTeamId}`);
      await emit(
        "shift.handover.submitted",
        { type: "handover", id: handoverId },
        {
          shiftDay: c.shiftDay,
          shift: c.shift,
          siteId: c.siteId,
          toTeamId: c.toTeamId,
          summary: c.summary,
          openItems: c.openItems,
        },
      );
      return { id: handoverId, events };
    }
    case "handover.acknowledge": {
      const row = must(k.get("fo_handovers", c.handoverId), `handover ${c.handoverId}`);
      if (row["author"] === ctx.actor) fail("you cannot acknowledge your own handover");
      await emit(
        "shift.handover.acknowledged",
        { type: "handover", id: c.handoverId },
        { note: c.note },
      );
      return { id: c.handoverId, events };
    }
    case "comment.add": {
      if (!targetExists(k, c.target))
        throw new FieldOpsError("NotFound", `${c.target.type} ${c.target.id} not found`);
      const commentId = mk("cmt");
      await emit(
        "comment.added",
        { type: "comment", id: commentId },
        { target: c.target, text: c.text },
      );
      return { id: commentId, events };
    }
    case "evidence.attach": {
      const store = ctx.evidence ?? fail("no evidence store is configured on this device");
      if (!targetExists(k, c.target))
        throw new FieldOpsError("NotFound", `${c.target.type} ${c.target.id} not found`);
      if (c.bytes.length === 0) throw new FieldOpsError("ValidationError", "the file is empty");
      if (c.bytes.length > MAX_EVIDENCE_BYTES)
        throw new FieldOpsError(
          "ValidationError",
          `files are limited to ${String(MAX_EVIDENCE_BYTES / 1024 / 1024)} MiB`,
        );
      const sha256 = sha256Hex(c.bytes);
      // File first, then the event: an event never references a file this device does not hold.
      await store.put(sha256, c.bytes, c.mime);
      const evidenceId = mk("ev");
      await emit(
        "evidence.attached",
        { type: "evidence", id: evidenceId },
        {
          target: c.target,
          sha256,
          size: c.bytes.length,
          mime: c.mime.toLowerCase(),
          name: c.name,
          note: c.note,
        },
      );
      return { id: evidenceId, events };
    }
    case "team.define": {
      const teamId = c.teamId ?? mk("team");
      if (c.siteId) must(k.get("rm_sites", c.siteId), `site ${c.siteId}`);
      await emit("team.defined", { type: "team", id: teamId }, { name: c.name, siteId: c.siteId });
      return { id: teamId, events };
    }
    case "team.addMember":
      must(k.get("fo_teams", c.teamId), `team ${c.teamId}`);
      if (!knownActors(k).includes(c.member)) fail(`${c.member} is not a member of this workspace`);
      await emit("team.member.added", { type: "team", id: c.teamId }, { member: c.member });
      return { id: c.teamId, events };
    case "team.removeMember": {
      const row = must(k.get("fo_teams", c.teamId), `team ${c.teamId}`);
      if (!(row["memberList"] as string[]).includes(c.member))
        fail(`${c.member} is not in this team`);
      await emit("team.member.removed", { type: "team", id: c.teamId }, { member: c.member });
      return { id: c.teamId, events };
    }
  }
}

/** Template content of a scheduled inspection's version (null when unknown or conflicting). */
export function templateVersion(kernel: Kernel, templateId: string, version: number) {
  return versionContent(kernel.get("fo_templates", templateId), version);
}
