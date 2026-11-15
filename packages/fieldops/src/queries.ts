/**
 * Local read API over the projections (no network). Activity histories are assembled from the ledger and
 * re-verified by TrustVault; files are checked against their signed hash.
 */
import type { Candidate, Kernel, Row, SignedEvent, Signer } from "@ghostrelay/kernel/core";
import {
  createEvidencePack,
  evidenceMatches,
  verifiedHistory,
  type EvidencePack,
  type VerifiedEvent,
} from "@ghostrelay/trustvault";
import { teamsOf, workOrderTaskIds, type EvidenceStore } from "./commands";
import { addDays, daysBetween, formatDay, utcDayOf, type Day } from "./days";
import { PRIORITIES, targetKey, type Target, type TemplateItem } from "./events";

const s = (v: unknown): string => (typeof v === "string" ? v : "");
const rank = (p: unknown) => PRIORITIES.indexOf(s(p) as (typeof PRIORITIES)[number]);
const OPEN_WO = new Set(["open", "in_progress", "on_hold", "completed", "approved"]);
const OPEN_TASK = new Set(["open", "assigned", "in_progress", "blocked", "done"]);

// ------------------------------------------------------------------ assets

export interface AssetFilter {
  text?: string;
  siteId?: string;
  status?: string;
  kind?: string;
  includeRetired?: boolean;
}

export interface AssetView {
  id: string;
  name: string;
  kind: string;
  siteId: string;
  siteName: string;
  status: string;
  statusConflict: boolean;
  retired: boolean;
  passport: Record<string, string | null>;
  passportConflicts: string[];
  openWorkOrders: number;
  openIncidents: number;
}

function assetView(k: Kernel, a: Row): AssetView {
  const pass = k.get("fo_passports", a.id);
  const siteId = s(a["siteId"]);
  return {
    id: a.id,
    name: s(a["name"]),
    kind: s(a["kind"]),
    siteId,
    siteName: s(k.get("rm_sites", siteId)?.["name"]) || siteId,
    status: s(a["status"]),
    statusConflict: a["statusConflict"] === true,
    retired: a["retired"] === true,
    passport: (pass?.["values"] as Record<string, string | null> | undefined) ?? {},
    passportConflicts: (pass?.["conflicts"] as string[] | undefined) ?? [],
    openWorkOrders: k
      .rows("fo_workorders")
      .filter((w) => w["assetId"] === a.id && OPEN_WO.has(s(w["status"]))).length,
    openIncidents: k
      .rows("rm_incidents")
      .filter((i) => i["assetId"] === a.id && i["state"] !== "closed").length,
  };
}

export function searchAssets(k: Kernel, f: AssetFilter = {}): AssetView[] {
  const terms = (f.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return k
    .rows("rm_assets")
    .filter(
      (a) =>
        (f.includeRetired === true || a["retired"] !== true) &&
        (!f.siteId || a["siteId"] === f.siteId) &&
        (!f.status || a["status"] === f.status) &&
        (!f.kind || a["kind"] === f.kind),
    )
    .map((a) => assetView(k, a))
    .filter((v) => {
      if (!terms.length) return true;
      const hay = [v.id, v.name, v.kind, v.siteName, ...Object.values(v.passport)]
        .join(" ")
        .toLowerCase();
      return terms.every((t) => hay.includes(t));
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function assetDetail(k: Kernel, assetId: string) {
  const a = k.get("rm_assets", assetId);
  if (!a) return null;
  const pass = k.get("fo_passports", assetId);
  const fields = (pass?.["fields"] as unknown as Record<string, Candidate[]> | undefined) ?? {};
  return {
    ...assetView(k, a),
    statusCandidates: (a["statuses"] as unknown as Candidate[] | undefined) ?? [],
    passportCandidates: Object.fromEntries(
      Object.entries(fields).map(([f, list]) => [
        f,
        list.map((c) => ({ value: s(c.v), actor: c.actor, event: c.id })),
      ]),
    ),
    workOrders: listWorkOrders(k, { assetId }),
    inspections: k
      .rows("rm_inspections")
      .filter((i) => i["assetId"] === assetId)
      .map((i) => inspectionView(k, i.id))
      .filter((x): x is InspectionView => x !== null),
    incidents: k.rows("rm_incidents").filter((i) => i["assetId"] === assetId),
  };
}

export function kinds(k: Kernel): string[] {
  return [...new Set(k.rows("rm_assets").map((a) => s(a["kind"])))].filter(Boolean).sort();
}

// ------------------------------------------------------------------ work orders

export interface WorkOrderFilter {
  status?: readonly string[];
  priority?: readonly string[];
  assignee?: string;
  teamId?: string;
  siteId?: string;
  assetId?: string;
  text?: string;
  openOnly?: boolean;
}

export function listWorkOrders(k: Kernel, f: WorkOrderFilter = {}): Row[] {
  const text = (f.text ?? "").toLowerCase();
  return k
    .rows("fo_workorders")
    .filter(
      (w) =>
        (!f.status?.length || f.status.includes(s(w["status"]))) &&
        (!f.priority?.length || f.priority.includes(s(w["priority"]))) &&
        (!f.assignee || w["assignee"] === f.assignee) &&
        (!f.teamId || w["teamId"] === f.teamId) &&
        (!f.siteId || w["siteId"] === f.siteId) &&
        (!f.assetId || w["assetId"] === f.assetId) &&
        (!f.openOnly || OPEN_WO.has(s(w["status"]))) &&
        (!text || `${w.id} ${s(w["title"])} ${s(w["description"])}`.toLowerCase().includes(text)),
    )
    .sort(
      (a, b) =>
        rank(b["priority"]) - rank(a["priority"]) ||
        Number(a["dueDay"] ?? 99999999) - Number(b["dueDay"] ?? 99999999) ||
        a.id.localeCompare(b.id),
    );
}

export function workOrderDetail(k: Kernel, workOrderId: string) {
  const row = k.get("fo_workorders", workOrderId);
  if (!row) return null;
  const tasks = workOrderTaskIds(k, workOrderId)
    .map((id) => k.get("rm_tasks", id))
    .filter((t): t is Row => t !== undefined);
  const done = tasks.filter((t) =>
    ["done", "verified", "cancelled"].includes(s(t["status"])),
  ).length;
  return { row, tasks, progress: { done, total: tasks.length } };
}

// ------------------------------------------------------------------ inspections

export interface ChecklistEntry {
  item: TemplateItem;
  value: boolean | number | string | null;
  note: string;
  conflict: boolean;
  candidates: {
    value: boolean | number | string | null;
    note: string;
    actor: string;
    event: string;
  }[];
}

export interface InspectionView {
  id: string;
  assetId: string;
  title: string;
  state: string;
  result: string | null;
  findings: { findingId: string; severity: number; text: string; by: string }[];
  templateId: string | null;
  templateVersion: number | null;
  templateMissing: boolean;
  dueDay: number | null;
  checklist: ChecklistEntry[];
  missingRequired: string[];
  answerConflicts: string[];
  closedIncomplete: boolean;
  closedDay: number | null;
  rejected: Row[];
}

export function inspectionView(k: Kernel, inspectionId: string): InspectionView | null {
  const row = k.get("rm_inspections", inspectionId);
  if (!row) return null;
  const meta = k.get("fo_inspection_meta", inspectionId);
  const items = (meta?.["items"] as unknown as TemplateItem[] | undefined) ?? [];
  const answers = (meta?.["answers"] as unknown as Record<string, Candidate[]> | undefined) ?? {};
  const checklist = items.map((item): ChecklistEntry => {
    const candidates = (answers[item.itemId] ?? []).map((c) => {
      const v = c.v as { value: boolean | number | string | null; note: string };
      return { value: v.value, note: v.note, actor: c.actor, event: c.id };
    });
    const distinct = new Set(candidates.map((c) => JSON.stringify(c.value)));
    return {
      item,
      value: distinct.size === 1 ? (candidates[0]?.value ?? null) : null,
      note: candidates.at(-1)?.note ?? "",
      conflict: distinct.size > 1,
      candidates,
    };
  });
  return {
    id: inspectionId,
    assetId: s(row["assetId"]),
    title: s(row["title"]),
    state: s(row["state"]),
    result: (row["result"] as string | null) ?? null,
    findings: (row["findings"] as unknown as InspectionView["findings"] | undefined) ?? [],
    templateId: (meta?.["templateId"] as string | null | undefined) ?? null,
    templateVersion: (meta?.["templateVersion"] as number | null | undefined) ?? null,
    templateMissing: meta?.["templateMissing"] === true,
    dueDay: (meta?.["dueDay"] as number | null | undefined) ?? null,
    checklist,
    missingRequired: (meta?.["missingRequired"] as string[] | undefined) ?? [],
    answerConflicts: (meta?.["answerConflicts"] as string[] | undefined) ?? [],
    closedIncomplete: meta?.["closedIncomplete"] === true,
    closedDay: (meta?.["closedDay"] as number | null | undefined) ?? null,
    rejected: [
      ...((row["rejected"] as unknown as Row[] | undefined) ?? []),
      ...((meta?.["rejected"] as unknown as Row[] | undefined) ?? []),
    ],
  };
}

export interface DueInspection {
  templateId: string;
  templateName: string;
  assetId: string;
  assetName: string;
  everyDays: number;
  /** Next due day; null for an asset never inspected with this template (due now). */
  nextDue: Day | null;
  status: "overdue" | "due" | "upcoming" | "scheduled";
  openInspectionId: string | null;
  lastClosedDay: Day | null;
}

/**
 * Recurring inspections computed locally (no scheduler events): for each template with a recurrence and asset
 * kind, and each active asset of that kind, next due = last closed inspection's due day (or close day) + interval.
 */
export function dueInspections(k: Kernel, today: Day, horizonDays = 14): DueInspection[] {
  const out: DueInspection[] = [];
  const metas = k.rows("fo_inspection_meta");
  for (const t of k.rows("fo_templates")) {
    const every = Number(t["everyDays"]);
    const kind = t["assetKind"];
    if (!every || typeof kind !== "string" || t["current"] === null) continue;
    for (const a of k
      .rows("rm_assets")
      .filter((x) => x["kind"] === kind && x["retired"] !== true)) {
      const mine = metas.filter((m) => m["templateId"] === t.id && m["assetId"] === a.id);
      const open = mine.find(
        (m) => m["state"] !== "closed" && k.get("rm_inspections", m.id)?.["state"] !== "closed",
      );
      const closed = mine
        .filter((m) => m["state"] === "closed")
        .map((m) => Number(m["dueDay"] ?? m["closedDay"]));
      const last = closed.length ? Math.max(...closed) : null;
      const nextDue = last === null ? null : addDays(last, every);
      const status: DueInspection["status"] = open
        ? "scheduled"
        : nextDue === null || nextDue < today
          ? nextDue === null
            ? "due"
            : "overdue"
          : nextDue === today
            ? "due"
            : "upcoming";
      if (status === "upcoming" && nextDue !== null && daysBetween(today, nextDue) > horizonDays)
        continue;
      out.push({
        templateId: t.id,
        templateName: s(t["name"]),
        assetId: a.id,
        assetName: s(a["name"]),
        everyDays: every,
        nextDue: open ? ((open["dueDay"] as number | null) ?? nextDue) : nextDue,
        status,
        openInspectionId: open?.id ?? null,
        lastClosedDay: last,
      });
    }
  }
  const order = { overdue: 0, due: 1, scheduled: 2, upcoming: 3 };
  return out.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      (a.nextDue ?? 0) - (b.nextDue ?? 0) ||
      a.assetName.localeCompare(b.assetName),
  );
}

// ------------------------------------------------------------------ calendar and my work

export interface CalendarEntry {
  day: Day;
  kind: "workorder" | "task" | "inspection" | "recurring" | "handover";
  id: string;
  title: string;
  status: string;
  priority?: string;
  assignee?: string | null;
}

export function calendar(k: Kernel, from: Day, to: Day, today: Day): CalendarEntry[] {
  const inRange = (d: unknown): d is number => typeof d === "number" && d >= from && d <= to;
  const out: CalendarEntry[] = [];
  for (const w of k.rows("fo_workorders"))
    if (inRange(w["dueDay"]))
      out.push({
        day: w["dueDay"],
        kind: "workorder",
        id: w.id,
        title: s(w["title"]),
        status: s(w["status"]),
        priority: s(w["priority"]),
        assignee: (w["assignee"] as string | null) ?? null,
      });
  for (const m of k.rows("fo_task_meta")) {
    const t = k.get("rm_tasks", m.id);
    if (t && inRange(m["dueDay"]))
      out.push({
        day: m["dueDay"],
        kind: "task",
        id: m.id,
        title: s(t["title"]),
        status: s(t["status"]),
        priority: s(t["priority"]),
        assignee: (t["assignee"] as string | null) ?? null,
      });
  }
  for (const m of k.rows("fo_inspection_meta")) {
    const day = m["dueDay"] ?? (m["state"] === "closed" ? m["closedDay"] : null);
    if (inRange(day))
      out.push({
        day,
        kind: "inspection",
        id: m.id,
        title: s(m["title"]),
        status: s(k.get("rm_inspections", m.id)?.["state"]),
      });
  }
  for (const d of dueInspections(k, today, Math.max(0, daysBetween(today, to)))) {
    if (d.status === "scheduled") continue;
    const day = d.nextDue === null || d.nextDue < today ? today : d.nextDue;
    if (inRange(day))
      out.push({
        day,
        kind: "recurring",
        id: `${d.templateId}/${d.assetId}`,
        title: `${d.templateName}: ${d.assetName}`,
        status: d.status,
      });
  }
  for (const h of k.rows("fo_handovers"))
    if (inRange(h["shiftDay"]))
      out.push({
        day: h["shiftDay"],
        kind: "handover",
        id: h.id,
        title: `${s(h["shift"])} shift handover`,
        status: h["acknowledged"] === true ? "acknowledged" : "awaiting acknowledgement",
      });
  return out.sort(
    (a, b) => a.day - b.day || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
  );
}

export function myWork(k: Kernel, actor: string, today: Day) {
  const teams = teamsOf(k, actor);
  const mine = (assignee: unknown, teamId: unknown) =>
    assignee === actor || (typeof teamId === "string" && teams.includes(teamId));
  return {
    teams,
    workOrders: listWorkOrders(k).filter(
      (w) => mine(w["assignee"], w["teamId"]) && OPEN_WO.has(s(w["status"])),
    ),
    tasks: k
      .rows("rm_tasks")
      .filter((t) => t["assignee"] === actor && OPEN_TASK.has(s(t["status"]))),
    inspectionsDue: dueInspections(k, today).filter((d) => d.status !== "upcoming"),
    handovers: k
      .rows("fo_handovers")
      .filter(
        (h) =>
          h["author"] !== actor &&
          !(h["acks"] as { by: string }[]).some((a) => a.by === actor) &&
          (h["toTeamId"] === null || teams.includes(s(h["toTeamId"]))),
      )
      .sort((a, b) => Number(b["shiftDay"]) - Number(a["shiftDay"])),
    approvals: listWorkOrders(k, { status: ["completed"] }).filter(
      (w) =>
        w["requiresApproval"] === true && w["completedBy"] !== actor && w["assignee"] !== actor,
    ),
  };
}

export function dashboard(k: Kernel, today: Day) {
  const wos = k.rows("fo_workorders");
  const open = wos.filter((w) => OPEN_WO.has(s(w["status"])));
  return {
    assets: k.rows("rm_assets").filter((a) => a["retired"] !== true).length,
    assetsDown: k
      .rows("rm_assets")
      .filter((a) => a["retired"] !== true && a["status"] !== "operational").length,
    openWorkOrders: open.length,
    criticalWorkOrders: open.filter((w) => w["priority"] === "critical").length,
    overdueWorkOrders: open.filter(
      (w) =>
        typeof w["dueDay"] === "number" &&
        w["dueDay"] < today &&
        !["completed", "approved"].includes(s(w["status"])),
    ).length,
    awaitingApproval: wos.filter(
      (w) => w["status"] === "completed" && w["requiresApproval"] === true,
    ).length,
    openIncidents: k.rows("rm_incidents").filter((i) => i["state"] !== "closed").length,
    inspectionsDue: dueInspections(k, today).filter(
      (d) => d.status === "due" || d.status === "overdue",
    ).length,
    openTasks: k.rows("rm_tasks").filter((t) => OPEN_TASK.has(s(t["status"]))).length,
  };
}

// ------------------------------------------------------------------ comments, evidence, activity

export function commentsFor(k: Kernel, t: Target): Row[] {
  const key = targetKey(t);
  return k
    .rows("fo_comments")
    .filter((c) => c["target"] === key)
    .sort((a, b) => Number(a["wall"]) - Number(b["wall"]) || a.id.localeCompare(b.id));
}

export function evidenceFor(k: Kernel, t: Target): Row[] {
  const key = targetKey(t);
  return k
    .rows("fo_evidence")
    .filter((c) => c["target"] === key)
    .sort((a, b) => Number(a["wall"]) - Number(b["wall"]) || a.id.localeCompare(b.id));
}

export type FileState =
  | { state: "verified"; sharedWith: number }
  | { state: "waiting"; detail: string }
  | { state: "corrupt"; detail: string };

/** Whether this device holds the file, it matches the signed hash, and how many peers confirmed receiving it. */
export async function evidenceFileState(store: EvidenceStore, row: Row): Promise<FileState> {
  const hash = s(row["sha256"]);
  const bytes = await store.get(hash).catch(() => null);
  if (!bytes)
    return {
      state: "waiting",
      detail: "the record has synced; the file arrives when a device holding it is connected live",
    };
  if (!evidenceMatches(bytes, hash, Number(row["size"])))
    return { state: "corrupt", detail: "stored bytes do not match the signed SHA-256" };
  const meta = store.meta ? await store.meta(hash).catch(() => null) : null;
  return { state: "verified", sharedWith: meta?.sentTo.length ?? 0 };
}

/** Events that belong to a record's history (its own events, linked tasks, comments, evidence). */
export function historySelector(k: Kernel, t: Target): (e: SignedEvent) => boolean {
  const key = targetKey(t);
  const tasks = t.type === "workorder" ? new Set(workOrderTaskIds(k, t.id)) : new Set<string>();
  return (e) => {
    const agg = e.header.agg;
    if (agg.type === t.type && agg.id === t.id) return true;
    if (agg.type === "task" && tasks.has(agg.id)) return true;
    const target = e.payload["target"] as { type?: unknown; id?: unknown } | undefined;
    if (
      (agg.type === "comment" || agg.type === "evidence") &&
      target &&
      `${s(target.type)}:${s(target.id)}` === key
    )
      return true;
    if (
      t.type === "workorder" ||
      t.type === "task" ||
      t.type === "inspection" ||
      t.type === "incident"
    )
      return false;
    // Asset histories include the asset's work orders, inspections and incidents being created.
    return (
      t.type === "asset" &&
      ["workorder.created", "inspection.scheduled", "incident.declared"].includes(e.header.type) &&
      e.payload["assetId"] === t.id
    );
  };
}

export interface ActivityEntry extends VerifiedEvent {
  summary: string;
  unsynced: boolean;
}

export function activity(k: Kernel, t: Target): { entries: ActivityEntry[]; ok: boolean } {
  const unsynced = new Set(k.unsyncedEvents().map((e) => e.id));
  const h = verifiedHistory(k, historySelector(k, t));
  return {
    ok: h.ok,
    entries: h.events.map((e) => ({
      ...e,
      summary: summarize(e.type, e.payload, e.actor),
      unsynced: unsynced.has(e.id),
    })),
  };
}

export function summarize(type: string, p: Record<string, unknown>, actor: string): string {
  const v = (key: string) =>
    typeof p[key] === "string" || typeof p[key] === "number" || typeof p[key] === "boolean"
      ? String(p[key])
      : "";
  switch (type) {
    case "asset.registered":
      return `${actor} registered ${v("name")} (${v("kind")})`;
    case "asset.renamed":
      return `${actor} renamed the asset to ${v("name")}`;
    case "asset.relocated":
      return `${actor} moved the asset to site ${v("siteId")}`;
    case "asset.status.set":
      return `${actor} set status ${v("status")}${v("reason") ? `: ${v("reason")}` : ""}`;
    case "asset.retired":
      return `${actor} retired the asset`;
    case "asset.passport.updated":
      return `${actor} set ${v("field")} = ${v("value") || "(empty)"}`;
    case "workorder.created":
      return `${actor} created work order "${v("title")}" (${v("priority")})`;
    case "workorder.assigned":
      return `${actor} assigned it to ${v("assignee") || "nobody"}${v("teamId") ? ` / team ${v("teamId")}` : ""}`;
    case "workorder.priority.changed":
      return `${actor} set priority ${v("priority")}`;
    case "workorder.rescheduled":
      return `${actor} set due ${typeof p["dueDay"] === "number" ? formatDay(p["dueDay"]) : "none"}`;
    case "workorder.status.changed":
    case "task.status.changed":
      return `${actor}: ${v("from")} → ${v("to")}${v("note") ? ` (${v("note")})` : ""}`;
    case "workorder.approval.decided":
      return `${actor} ${v("decision") === "approve" ? "approved" : "rejected"}${v("note") ? `: ${v("note")}` : ""}`;
    case "task.created":
      return `${actor} created task "${v("title")}"`;
    case "task.assigned":
      return `${actor} assigned the task to ${v("assignee")}`;
    case "task.checklist.completed":
      return `${actor} checked "${v("label")}"`;
    case "inspection.scheduled":
      return `${actor} scheduled "${v("title")}"${typeof p["dueDay"] === "number" ? ` for ${formatDay(p["dueDay"])}` : ""}`;
    case "inspection.item.answered":
      return `${actor} answered ${v("itemId")}: ${v("value")}${v("note") ? ` (${v("note")})` : ""}`;
    case "inspection.finding.recorded":
      return `${actor} recorded a severity ${v("severity")} finding: ${v("text")}`;
    case "inspection.result.decided":
      return `${actor} decided ${v("result")}${v("basis") ? `: ${v("basis")}` : ""}`;
    case "inspection.closed":
      return `${actor} closed the inspection`;
    case "incident.declared":
      return `${actor} declared "${v("title")}" (severity ${v("severity")})`;
    case "incident.severity.changed":
      return `${actor} set severity ${v("severity")}`;
    case "incident.state.changed":
      return `${actor}: ${v("from")} → ${v("to")}`;
    case "incident.note.added":
      return `${actor}: ${v("text")}`;
    case "shift.handover.submitted":
      return `${actor} handed over the ${v("shift")} shift`;
    case "shift.handover.acknowledged":
      return `${actor} acknowledged${v("note") ? `: ${v("note")}` : ""}`;
    case "comment.added":
      return `${actor}: ${v("text")}`;
    case "evidence.attached":
      return `${actor} attached ${v("name")} (${v("mime")}, ${Math.max(1, Math.round(Number(p["size"]) / 1024)).toString()} KiB)`;
    default:
      return `${actor}: ${type}`;
  }
}

/** Signed, self-contained evidence pack for one record (verifies offline with TrustVault). */
export function exportEvidencePack(o: {
  kernel: Kernel;
  signer: Signer;
  actor: string;
  anchors: Record<string, string>;
  target: Target;
}): Promise<EvidencePack> {
  return createEvidencePack({
    kernel: o.kernel,
    signer: o.signer,
    actor: o.actor,
    workspaceId: o.kernel.workspaceId,
    anchors: o.anchors,
    subject: o.target,
    select: historySelector(o.kernel, o.target),
  });
}

// ------------------------------------------------------------------ sync visibility and conflicts

/** Local changes not yet acknowledged by any peer, by record (`type:id`). */
export function unsyncedByTarget(k: Kernel): Map<string, number> {
  const out = new Map<string, number>();
  const bump = (key: string) => out.set(key, (out.get(key) ?? 0) + 1);
  for (const e of k.unsyncedEvents()) {
    const agg = e.header.agg;
    const target = e.payload["target"] as { type?: unknown; id?: unknown } | undefined;
    if ((agg.type === "comment" || agg.type === "evidence") && target)
      bump(`${s(target.type)}:${s(target.id)}`);
    else bump(`${agg.type}:${agg.id}`);
    if (agg.type === "task") {
      const wo = s(k.get("fo_task_meta", agg.id)?.["workOrderId"]);
      if (wo) bump(`workorder:${wo}`);
    }
  }
  return out;
}

export interface FieldOpsConflict {
  target: Target | { type: string; id: string };
  kind: string;
  detail: string;
}

export function fieldOpsConflicts(k: Kernel): FieldOpsConflict[] {
  const out: FieldOpsConflict[] = [];
  for (const w of k.rows("fo_workorders")) {
    const t = { type: "workorder", id: w.id };
    if (w["assignmentConflict"] === true)
      out.push({
        target: t,
        kind: "assignment",
        detail: "concurrent assignments; reassign with both in view",
      });
    if (w["priorityConflict"] === true)
      out.push({
        target: t,
        kind: "priority",
        detail: `concurrent priorities; treated as ${s(w["priority"])}`,
      });
    if (w["dueConflict"] === true)
      out.push({ target: t, kind: "due day", detail: "concurrent due days; the earliest applies" });
    if (w["statusConflict"] === true)
      out.push({ target: t, kind: "status", detail: "a concurrent status change was rejected" });
    if (w["approvalConflict"] === true)
      out.push({
        target: t,
        kind: "approval",
        detail: "concurrent approval decisions; the rejection prevails",
      });
  }
  for (const p of k.rows("fo_passports"))
    for (const f of p["conflicts"] as string[])
      out.push({
        target: { type: "asset", id: p.id },
        kind: `passport ${f}`,
        detail: "concurrent different values",
      });
  for (const m of k.rows("fo_inspection_meta")) {
    const t = { type: "inspection", id: m.id };
    for (const i of m["answerConflicts"] as string[])
      out.push({ target: t, kind: `answer ${i}`, detail: "concurrent different answers" });
    if (m["closedIncomplete"] === true)
      out.push({
        target: t,
        kind: "closed incomplete",
        detail: "closed concurrently with missing or conflicting answers",
      });
  }
  for (const t of k.rows("fo_templates"))
    if ((t["conflictVersions"] as number[]).length)
      out.push({
        target: { type: "template", id: t.id },
        kind: "template version",
        detail: `versions ${(t["conflictVersions"] as number[]).join(", ")} were defined concurrently; define a new version`,
      });
  for (const t of k.rows("fo_teams"))
    if (t["nameConflict"] === true)
      out.push({
        target: { type: "team", id: t.id },
        kind: "team name",
        detail: "concurrent renames",
      });
  return out;
}

/** Day of an event's advisory wall clock (UTC) for display grouping. */
export const eventDay = (e: { wall: number }): Day => utcDayOf(e.wall);
export const actorName = (k: Kernel, actor: string): string =>
  s(k.rows("rm_devices").find((d) => d["actor"] === actor)?.["label"]) || actor;
