/**
 * The `fieldops` projector: one owner for every `fo_*` table (ADR 0023). Pure fold over the linearized
 * events; never last-write-wins for decisions:
 * - passport fields, template versions, team names and inspection answers are multi-value registers;
 * - work order priority resolves to the highest and due day to the earliest while in conflict;
 * - work order transitions check the declared `from`; stale or invalid ones are logged, never applied;
 * - approvals enforce separation of duties, and a rejection concurrent with an approval prevails;
 * - team membership is an observed-remove set.
 */
import {
  DEFAULT_PROJECTORS,
  asText,
  mvrWrite,
  type Candidate,
  type CanonicalValue,
  type Payload,
  type ProjectedEvent,
  type ProjectionContext,
  type Projector,
  type Row,
} from "@ghostrelay/kernel/core";
import { utcDayOf } from "./days";
import {
  PRIORITIES,
  WORKORDER_TRANSITIONS,
  answerProblem,
  targetKey,
  type TemplateItem,
  type WorkOrderState,
} from "./events";

const MAX_LOG = 50;
type Mut = Record<string, CanonicalValue>;

const str = (p: Payload, key: string): string => asText(p[key]);
const strOrNull = (p: Payload, key: string): string | null =>
  typeof p[key] === "string" ? p[key] : null;
const numOrNull = (p: Payload, key: string): number | null =>
  typeof p[key] === "number" ? p[key] : null;
const cands = (v: CanonicalValue | undefined): Candidate[] =>
  ((v as unknown as Candidate[] | undefined) ?? []).slice();
const ref = (e: ProjectedEvent) => ({ dev: e.header.dev, seq: e.header.seq, id: e.id });
type Ref = ReturnType<typeof ref>;
const asRef = (v: CanonicalValue | undefined): Ref | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as unknown as Ref) : null;

function distinct(values: readonly CanonicalValue[]): CanonicalValue[] {
  const seen = new Map<string, CanonicalValue>();
  for (const v of values) seen.set(JSON.stringify(v), v);
  return [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}

function agreed(
  list: readonly Candidate[],
  pick: (v: CanonicalValue) => CanonicalValue = (v) => v,
): { value: CanonicalValue; conflict: boolean } {
  const values = distinct(list.map((c) => pick(c.v)));
  return values.length === 1
    ? { value: values[0] ?? null, conflict: false }
    : { value: null, conflict: values.length > 1 };
}

function appendLog(
  row: Row | Mut,
  field: string,
  entry: CanonicalValue,
): { list: CanonicalValue[]; count: number } {
  const list = ((row[field] as CanonicalValue[] | undefined) ?? []).slice();
  list.push(entry);
  return { list: list.slice(-MAX_LOG), count: Number(row[`${field}Count`] ?? 0) + 1 };
}

function rejected(row: Row, e: ProjectedEvent, reason: string, extra: Mut = {}): Row {
  const { list, count } = appendLog(row, "rejected", {
    event: e.id,
    type: e.header.type,
    actor: e.header.actor,
    reason,
    ...extra,
  });
  return { ...row, rejected: list, rejectedCount: count, lastEvent: e.id };
}

const PRIORITY_RANK = (p: string) => PRIORITIES.indexOf(p as (typeof PRIORITIES)[number]);

// ------------------------------------------------------------------ work orders

function workOrder(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("fo_workorders", id);
  const actor = e.header.actor;
  if (e.header.type === "workorder.created") {
    if (row) {
      ctx.put("fo_workorders", rejected(row, e, "work order already created"));
      return;
    }
    const origin = p["origin"] as { type: string; id: string } | null;
    ctx.put("fo_workorders", {
      id,
      title: str(p, "title"),
      description: str(p, "description"),
      siteId: str(p, "siteId"),
      assetId: strOrNull(p, "assetId"),
      origin,
      originKey: origin ? targetKey(origin) : "",
      requiresApproval: p["requiresApproval"] === true,
      status: "open",
      priority: str(p, "priority"),
      priorities: mvrWrite([], e, str(p, "priority"), ctx),
      priorityConflict: false,
      dueDay: numOrNull(p, "dueDay"),
      dues: mvrWrite([], e, numOrNull(p, "dueDay"), ctx),
      dueConflict: false,
      assignee: null,
      teamId: null,
      assigneeKey: "",
      teamKey: "",
      assignments: [],
      assignmentConflict: false,
      completedBy: null,
      completedRef: null,
      approvedBy: [],
      approvalRef: null,
      lastDecisionRef: null,
      approvalConflict: false,
      decisions: [],
      decisionsCount: 0,
      history: [{ to: "open", by: actor, event: e.id, wall: e.header.wall, note: "" }],
      historyCount: 1,
      rejected: [],
      rejectedCount: 0,
      createdBy: actor,
      createdEvent: e.id,
      createdWall: e.header.wall,
      lastEvent: e.id,
    });
    return;
  }
  if (!row) return; // honest writers always see the creation
  const status = asText(row["status"]) as WorkOrderState;
  const terminal = status === "closed" || status === "cancelled";
  switch (e.header.type) {
    case "workorder.assigned": {
      if (terminal) {
        ctx.put("fo_workorders", rejected(row, e, `work order is ${status}`));
        return;
      }
      const assignments = mvrWrite(
        cands(row["assignments"]),
        e,
        { assignee: strOrNull(p, "assignee"), teamId: strOrNull(p, "teamId") },
        ctx,
      );
      const a = agreed(assignments);
      const v = a.value as { assignee: string | null; teamId: string | null } | null;
      ctx.put("fo_workorders", {
        ...row,
        assignments,
        assignee: v?.assignee ?? null,
        teamId: v?.teamId ?? null,
        assigneeKey: v?.assignee ?? "",
        teamKey: v?.teamId ?? "",
        assignmentConflict: a.conflict,
        lastEvent: e.id,
      });
      return;
    }
    case "workorder.priority.changed": {
      if (terminal) {
        ctx.put("fo_workorders", rejected(row, e, `work order is ${status}`));
        return;
      }
      const priorities = mvrWrite(cands(row["priorities"]), e, str(p, "priority"), ctx);
      const values = distinct(priorities.map((c) => c.v)).map(String);
      const priority = values.reduce(
        (best, v) => (PRIORITY_RANK(v) > PRIORITY_RANK(best) ? v : best),
        values[0] ?? "normal",
      );
      ctx.put("fo_workorders", {
        ...row,
        priorities,
        priority,
        priorityConflict: values.length > 1,
        lastEvent: e.id,
      });
      return;
    }
    case "workorder.rescheduled": {
      if (terminal) {
        ctx.put("fo_workorders", rejected(row, e, `work order is ${status}`));
        return;
      }
      const dues = mvrWrite(cands(row["dues"]), e, numOrNull(p, "dueDay"), ctx);
      const values = distinct(dues.map((c) => c.v));
      const days = values.filter((v): v is number => typeof v === "number");
      ctx.put("fo_workorders", {
        ...row,
        dues,
        dueDay: days.length ? Math.min(...days) : null,
        dueConflict: values.length > 1,
        lastEvent: e.id,
      });
      return;
    }
    case "workorder.status.changed": {
      const from = str(p, "from") as WorkOrderState;
      const to = str(p, "to") as WorkOrderState;
      if (from !== status) {
        ctx.put("fo_workorders", {
          ...rejected(row, e, "stale transition: the work order changed concurrently", {
            from,
            to,
            actual: status,
          }),
          statusConflict: true,
        });
        return;
      }
      if (!WORKORDER_TRANSITIONS[from].includes(to)) {
        ctx.put(
          "fo_workorders",
          rejected(row, e, `transition ${from} -> ${to} is not allowed`, {
            from,
            to,
            actual: status,
          }),
        );
        return;
      }
      if (from === "completed" && to === "closed" && row["requiresApproval"] === true) {
        ctx.put(
          "fo_workorders",
          rejected(row, e, "this work order needs an approval before it can be closed", {
            from,
            to,
            actual: status,
          }),
        );
        return;
      }
      const { list, count } = appendLog(row, "history", {
        from,
        to,
        by: actor,
        event: e.id,
        wall: e.header.wall,
        note: str(p, "note"),
      });
      const completed = to === "completed";
      ctx.put("fo_workorders", {
        ...row,
        status: to,
        statusConflict: false,
        history: list,
        historyCount: count,
        ...(completed
          ? { completedBy: actor, completedRef: ref(e), approvedBy: [], approvalRef: null }
          : {}),
        ...(from === "completed" && to === "in_progress"
          ? { completedBy: null, completedRef: null }
          : {}),
        lastEvent: e.id,
      });
      return;
    }
    case "workorder.approval.decided": {
      const decision = str(p, "decision");
      const note = str(p, "note");
      const performers = [row["completedBy"], row["assignee"]].filter(
        (x): x is string => typeof x === "string",
      );
      const approvalRef = asRef(row["approvalRef"]);
      const lastDecision = asRef(row["lastDecisionRef"]);
      const logDecision = (r: Row, outcome: string, extra: Mut = {}): Row => {
        const { list, count } = appendLog(r, "decisions", {
          decision,
          by: actor,
          event: e.id,
          wall: e.header.wall,
          note,
          outcome,
        });
        return { ...r, decisions: list, decisionsCount: count, ...extra, lastEvent: e.id };
      };
      if (performers.includes(actor)) {
        ctx.put(
          "fo_workorders",
          logDecision(
            rejected(
              row,
              e,
              "separation of duties: the approver completed or is assigned to this work order",
            ),
            "refused",
          ),
        );
        return;
      }
      if (status === "completed") {
        const history = appendLog(row, "history", {
          from: status,
          to: decision === "approve" ? "approved" : "in_progress",
          by: actor,
          event: e.id,
          wall: e.header.wall,
          note,
        });
        const base = {
          history: history.list,
          historyCount: history.count,
          lastDecisionRef: ref(e),
          approvalConflict: false,
        };
        ctx.put(
          "fo_workorders",
          decision === "approve"
            ? logDecision(row, "applied", {
                ...base,
                status: "approved",
                approvedBy: [actor],
                approvalRef: ref(e),
              })
            : logDecision(row, "applied", {
                ...base,
                status: "in_progress",
                completedBy: null,
                completedRef: null,
              }),
        );
        return;
      }
      // Deny-overrides: a rejection that did not see the approval wins over it, even after close-out.
      if (
        decision === "reject" &&
        approvalRef &&
        !ctx.sees(approvalRef) &&
        (status === "approved" || status === "closed")
      ) {
        const history = appendLog(row, "history", {
          from: status,
          to: "in_progress",
          by: actor,
          event: e.id,
          wall: e.header.wall,
          note: `concurrent rejection overrides approval. ${note}`.trim(),
        });
        ctx.put(
          "fo_workorders",
          logDecision(row, "applied (overrides a concurrent approval)", {
            status: "in_progress",
            history: history.list,
            historyCount: history.count,
            completedBy: null,
            completedRef: null,
            approvedBy: [],
            approvalRef: null,
            approvalConflict: true,
            lastDecisionRef: ref(e),
          }),
        );
        return;
      }
      if (
        decision === "approve" &&
        status === "approved" &&
        approvalRef &&
        !ctx.sees(approvalRef)
      ) {
        const approvedBy = [
          ...new Set([...((row["approvedBy"] as string[] | undefined) ?? []), actor]),
        ].sort();
        ctx.put(
          "fo_workorders",
          logDecision(row, "applied (concurrent second approval)", { approvedBy }),
        );
        return;
      }
      const concurrent = lastDecision !== null && !ctx.sees(lastDecision);
      ctx.put(
        "fo_workorders",
        logDecision(rejected(row, e, `stale decision: the work order is ${status}`), "stale", {
          approvalConflict: concurrent || row["approvalConflict"] === true,
        }),
      );
      return;
    }
  }
}

// ------------------------------------------------------------------ templates and inspections

interface TemplateContent {
  name: string;
  assetKind: string | null;
  everyDays: number;
  items: TemplateItem[];
}

function templateVersions(row: Row | undefined): Record<string, Candidate[]> {
  return { ...((row?.["versions"] as unknown as Record<string, Candidate[]> | undefined) ?? {}) };
}

/** The single content of a version, or null when the version is unknown or conflicting. */
export function versionContent(row: Row | undefined, version: number): TemplateContent | null {
  const list = templateVersions(row)[String(version)] ?? [];
  const values = distinct(list.map((c) => c.v));
  return values.length === 1 ? (values[0] as unknown as TemplateContent) : null;
}

function template(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("fo_templates", id);
  const version = Number(p["version"]);
  const content = {
    name: str(p, "name"),
    assetKind: strOrNull(p, "assetKind"),
    everyDays: Number(p["everyDays"]),
    items: p["items"] as CanonicalValue,
  };
  const versions = templateVersions(row);
  versions[String(version)] = mvrWrite(versions[String(version)] ?? [], e, content, ctx);
  const numbers = Object.keys(versions)
    .map(Number)
    .sort((a, b) => b - a);
  const tmp = { id, versions } as unknown as Row;
  const conflictVersions = numbers.filter((v) => versionContent(tmp, v) === null);
  const current = numbers.find((v) => versionContent(tmp, v) !== null) ?? null;
  const c = current === null ? null : versionContent(tmp, current);
  ctx.put("fo_templates", {
    id,
    versions: versions,
    current,
    latest: numbers[0] ?? version,
    conflictVersions,
    name: c?.name ?? content.name,
    assetKind: c?.assetKind ?? null,
    assetKindKey: c?.assetKind ?? "",
    everyDays: c?.everyDays ?? 0,
    items: (c?.items ?? []) as unknown as CanonicalValue,
    definedBy: (row?.["definedBy"] as string | undefined) ?? e.header.actor,
    lastEvent: e.id,
  });
}

function answerState(
  items: readonly TemplateItem[],
  answers: Record<string, Candidate[]>,
): { missingRequired: string[]; answerConflicts: string[]; answered: number } {
  const missingRequired: string[] = [];
  const answerConflicts: string[] = [];
  let answered = 0;
  for (const item of items) {
    const list = answers[item.itemId] ?? [];
    const a = agreed(list, (v) => (v as { value: CanonicalValue }).value);
    if (a.conflict) answerConflicts.push(item.itemId);
    if (list.length) answered++;
    if (item.required && !list.length) missingRequired.push(item.itemId);
  }
  return { missingRequired, answerConflicts, answered };
}

function inspection(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("fo_inspection_meta", id);
  if (e.header.type === "inspection.scheduled") {
    if (row) return; // duplicate scheduling is logged by the kernel projector
    const templateId = strOrNull(p, "templateId");
    const templateVersion = numOrNull(p, "templateVersion");
    const content =
      templateId && templateVersion !== null
        ? versionContent(ctx.get("fo_templates", templateId), templateVersion)
        : null;
    const items = content?.items ?? [];
    const state = answerState(items, {});
    ctx.put("fo_inspection_meta", {
      id,
      assetId: str(p, "assetId"),
      title: str(p, "title"),
      templateId,
      templateKey: templateId ?? "",
      templateVersion,
      templateMissing: templateId !== null && content === null,
      dueDay: numOrNull(p, "dueDay"),
      items: items as unknown as CanonicalValue,
      answers: {},
      ...state,
      results: [],
      decided: false,
      state: "scheduled",
      closedIncomplete: false,
      closedDay: null,
      closedBy: null,
      scheduledBy: e.header.actor,
      scheduledWall: e.header.wall,
      rejected: [],
      rejectedCount: 0,
      lastEvent: e.id,
    });
    return;
  }
  if (!row) return;
  const items = row["items"] as unknown as TemplateItem[];
  switch (e.header.type) {
    case "inspection.item.answered": {
      if (row["state"] === "closed") {
        ctx.put("fo_inspection_meta", rejected(row, e, "inspection is closed"));
        return;
      }
      const itemId = str(p, "itemId");
      const item = items.find((i) => i.itemId === itemId);
      if (!item) {
        ctx.put("fo_inspection_meta", rejected(row, e, `unknown checklist item ${itemId}`));
        return;
      }
      const problem = answerProblem(item, p["value"]);
      if (problem) {
        ctx.put("fo_inspection_meta", rejected(row, e, `${item.label}: ${problem}`));
        return;
      }
      const answers = { ...(row["answers"] as unknown as Record<string, Candidate[]>) };
      answers[itemId] = mvrWrite(
        answers[itemId] ?? [],
        e,
        { value: p["value"] ?? null, note: str(p, "note") },
        ctx,
      );
      ctx.put("fo_inspection_meta", {
        ...row,
        answers: answers,
        ...answerState(items, answers),
        lastEvent: e.id,
      });
      return;
    }
    case "inspection.result.decided": {
      if (row["state"] === "closed") return;
      const results = mvrWrite(cands(row["results"]), e, str(p, "result"), ctx);
      ctx.put("fo_inspection_meta", {
        ...row,
        results,
        decided: !agreed(results).conflict,
        lastEvent: e.id,
      });
      return;
    }
    case "inspection.closed": {
      // Mirrors the kernel rule (close needs an undisputed result); the kernel projector logs refusals.
      if (row["state"] === "closed" || row["decided"] !== true) return;
      const incomplete =
        (row["missingRequired"] as string[]).length > 0 ||
        (row["answerConflicts"] as string[]).length > 0;
      ctx.put("fo_inspection_meta", {
        ...row,
        state: "closed",
        closedIncomplete: incomplete,
        closedDay: utcDayOf(e.header.wall),
        closedBy: e.header.actor,
        lastEvent: e.id,
      });
      return;
    }
  }
}

// ------------------------------------------------------------------ the rest

function passport(e: ProjectedEvent, ctx: ProjectionContext): void {
  const id = e.header.agg.id;
  const row = ctx.get("fo_passports", id);
  const field = str(e.payload, "field");
  const fields = {
    ...((row?.["fields"] as unknown as Record<string, Candidate[]> | undefined) ?? {}),
  };
  fields[field] = mvrWrite(fields[field] ?? [], e, str(e.payload, "value"), ctx);
  const values: Mut = {};
  const conflicts: string[] = [];
  for (const [f, list] of Object.entries(fields)) {
    const a = agreed(list);
    values[f] = a.value;
    if (a.conflict) conflicts.push(f);
  }
  ctx.put("fo_passports", {
    id,
    fields: fields,
    values,
    conflicts: conflicts.sort(),
    lastEvent: e.id,
  });
}

function handover(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("fo_handovers", id);
  if (e.header.type === "shift.handover.submitted") {
    if (row) {
      ctx.put("fo_handovers", rejected(row, e, "handover already submitted"));
      return;
    }
    ctx.put("fo_handovers", {
      id,
      author: e.header.actor,
      shiftDay: Number(p["shiftDay"]),
      shift: str(p, "shift"),
      siteId: str(p, "siteId"),
      toTeamId: strOrNull(p, "toTeamId"),
      toTeamKey: strOrNull(p, "toTeamId") ?? "",
      summary: str(p, "summary"),
      openItems: p["openItems"] ?? [],
      acks: [],
      acknowledged: false,
      submittedWall: e.header.wall,
      rejected: [],
      rejectedCount: 0,
      lastEvent: e.id,
    });
    return;
  }
  if (!row) return;
  if (e.header.actor === row["author"]) {
    ctx.put("fo_handovers", rejected(row, e, "the author cannot acknowledge their own handover"));
    return;
  }
  const acks = (row["acks"] as { by: string }[]).slice();
  if (acks.some((a) => a.by === e.header.actor)) return;
  ctx.put("fo_handovers", {
    ...row,
    acks: [...acks, { by: e.header.actor, note: str(p, "note"), event: e.id, wall: e.header.wall }],
    acknowledged: true,
    lastEvent: e.id,
  });
}

function team(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("fo_teams", id);
  if (e.header.type === "team.defined") {
    const names = mvrWrite(cands(row?.["names"]), e, str(p, "name"), ctx);
    const a = agreed(names);
    ctx.put("fo_teams", {
      id,
      names,
      name: a.value ?? (row?.["name"] as string | undefined) ?? str(p, "name"),
      nameConflict: a.conflict,
      siteId: strOrNull(p, "siteId"),
      members: row?.["members"] ?? {},
      memberList: row?.["memberList"] ?? [],
      lastEvent: e.id,
    });
    return;
  }
  if (!row) return;
  const member = str(p, "member");
  const previous = row["members"] as unknown as Record<string, Candidate[]>;
  const adds =
    e.header.type === "team.member.added"
      ? [...(previous[member] ?? []), { v: true, ...ref(e), actor: e.header.actor }]
      : // Observed-remove: only the additions this removal has seen are removed; a concurrent add survives.
        (previous[member] ?? []).filter((c) => !ctx.sees(c));
  const members = Object.fromEntries(
    [
      ...Object.entries(previous).filter(([m]) => m !== member),
      ...(adds.length ? [[member, adds] as const] : []),
    ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  ctx.put("fo_teams", { ...row, members, memberList: Object.keys(members), lastEvent: e.id });
}

export const fieldOpsProjector: Projector = {
  name: "fieldops",
  version: 1,
  tables: [
    "fo_passports",
    "fo_workorders",
    "fo_task_meta",
    "fo_templates",
    "fo_inspection_meta",
    "fo_handovers",
    "fo_evidence",
    "fo_comments",
    "fo_teams",
  ],
  indexes: {
    fo_workorders: [
      "status",
      "priority",
      "assigneeKey",
      "teamKey",
      "assetId",
      "siteId",
      "originKey",
    ],
    fo_task_meta: ["workOrderId"],
    fo_templates: ["assetKindKey"],
    fo_inspection_meta: ["assetId", "templateKey"],
    fo_handovers: ["siteId", "shiftDay", "toTeamKey"],
    fo_evidence: ["target"],
    fo_comments: ["target"],
  },
  handles: [
    "asset.passport.updated",
    "workorder.created",
    "workorder.assigned",
    "workorder.priority.changed",
    "workorder.rescheduled",
    "workorder.status.changed",
    "workorder.approval.decided",
    "task.created",
    "inspection.template.defined",
    "inspection.scheduled",
    "inspection.item.answered",
    "inspection.result.decided",
    "inspection.closed",
    "shift.handover.submitted",
    "shift.handover.acknowledged",
    "comment.added",
    "evidence.attached",
    "team.defined",
    "team.member.added",
    "team.member.removed",
  ],
  apply(e, ctx) {
    const t = e.header.type;
    const p = e.payload;
    if (t.startsWith("workorder.")) {
      workOrder(e, ctx);
      return;
    }
    if (t === "inspection.template.defined") {
      template(e, ctx);
      return;
    }
    if (t.startsWith("inspection.")) {
      inspection(e, ctx);
      return;
    }
    if (t === "asset.passport.updated") {
      passport(e, ctx);
      return;
    }
    if (t.startsWith("shift.handover.")) {
      handover(e, ctx);
      return;
    }
    if (t.startsWith("team.")) {
      team(e, ctx);
      return;
    }
    const id = e.header.agg.id;
    if (t === "task.created") {
      if (ctx.get("fo_task_meta", id)) return;
      ctx.put("fo_task_meta", {
        id,
        workOrderId: strOrNull(p, "workOrderId") ?? "",
        dueDay: numOrNull(p, "dueDay"),
        lastEvent: e.id,
      });
      return;
    }
    const target = p["target"] as { type: string; id: string };
    if (t === "comment.added") {
      if (ctx.get("fo_comments", id)) return;
      ctx.put("fo_comments", {
        id,
        target: targetKey(target),
        targetType: target.type,
        targetId: target.id,
        text: str(p, "text"),
        by: e.header.actor,
        wall: e.header.wall,
        event: e.id,
        lastEvent: e.id,
      });
      return;
    }
    if (t === "evidence.attached") {
      if (ctx.get("fo_evidence", id)) return;
      ctx.put("fo_evidence", {
        id,
        target: targetKey(target),
        targetType: target.type,
        targetId: target.id,
        sha256: str(p, "sha256"),
        size: Number(p["size"]),
        mime: str(p, "mime"),
        name: str(p, "name"),
        note: str(p, "note"),
        by: e.header.actor,
        dev: e.header.dev,
        wall: e.header.wall,
        event: e.id,
        lastEvent: e.id,
      });
    }
  },
};

/** Kernel projectors plus FieldOps, for `Kernel.open({ projectors })`. */
export function fieldOpsProjectors(): readonly Projector[] {
  return [...DEFAULT_PROJECTORS, fieldOpsProjector];
}
