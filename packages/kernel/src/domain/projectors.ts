/**
 * Aggregate projectors: operational workspace, assets, tasks, inspections, incidents.
 *
 * Conflict policy (ADR 0021 §8), never last-write-wins for decisions:
 * - Single-valued fields are multi-value registers (MVR): concurrent writes are all kept until a write that
 *   causally sees every candidate resolves them.
 * - Safety-sensitive MVRs resolve to the most restrictive candidate while in conflict (asset status,
 *   incident severity) or to an explicit `disputed` state that blocks close-out (inspection result).
 * - State machines check the declared `from` against the projected state; mismatches are recorded as
 *   rejected transitions, never applied.
 */
import { asText, type CanonicalValue } from "../codec";
import type { Payload } from "../envelope";
import type { ProjectedEvent, ProjectionContext, Projector, Row } from "../projection";

// ------------------------------------------------------------------ helpers

// A type alias (not an interface): interfaces are not assignable to CanonicalValue's index signature.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type Candidate = {
  v: CanonicalValue;
  dev: string;
  seq: number;
  id: string;
  actor: string;
};

const MAX_LOG = 50;

function str(p: Payload, key: string): string {
  return asText(p[key]);
}

function candidates(row: Row | undefined, field: string): Candidate[] {
  return ((row?.[field] as unknown as Candidate[] | undefined) ?? []).slice();
}

/** MVR write: drop candidates the writer has seen, add the new value. Sorted for determinism. */
export function mvrWrite(
  existing: readonly Candidate[],
  e: ProjectedEvent,
  value: CanonicalValue,
  ctx: ProjectionContext,
): Candidate[] {
  const kept = existing.filter((c) => !ctx.sees(c));
  kept.push({ v: value, dev: e.header.dev, seq: e.header.seq, id: e.id, actor: e.header.actor });
  return kept.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function distinctValues(cands: readonly Candidate[]): CanonicalValue[] {
  const seen = new Map<string, CanonicalValue>();
  for (const c of cands) seen.set(JSON.stringify(c.v), c.v);
  return [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}

/** Resolved value when all candidates agree, otherwise null (conflict). */
function agreed(cands: readonly Candidate[]): CanonicalValue {
  const values = distinctValues(cands);
  return values.length === 1 ? (values[0] ?? null) : null;
}

function log(
  row: Row | undefined,
  field: string,
  entry: CanonicalValue,
): { list: CanonicalValue[]; count: number } {
  const list = ((row?.[field] as CanonicalValue[] | undefined) ?? []).slice();
  list.push(entry);
  const count = Number(row?.[`${field}Count`] ?? 0) + 1;
  return { list: list.slice(-MAX_LOG), count };
}

function rejected(
  row: Row,
  e: ProjectedEvent,
  reason: string,
  extra: Record<string, CanonicalValue> = {},
): Row {
  const { list, count } = log(row, "rejected", {
    event: e.id,
    type: e.header.type,
    actor: e.header.actor,
    reason,
    ...extra,
  });
  return { ...row, rejected: list, rejectedCount: count, lastEvent: e.id };
}

// ------------------------------------------------------------------ operational workspace

export const workspaceProjector: Projector = {
  name: "workspace",
  version: 1,
  tables: ["rm_workspace", "rm_devices", "rm_sites"],
  indexes: { rm_devices: ["state", "actor"] },
  handles: [
    "workspace.created",
    "workspace.renamed",
    "workspace.device.admitted",
    "workspace.device.removed",
    "workspace.site.defined",
  ],
  apply(e, ctx) {
    const p = e.payload;
    const ws = e.header.ws;
    const row = ctx.get("rm_workspace", ws);
    switch (e.header.type) {
      case "workspace.created": {
        if (row) {
          ctx.put("rm_workspace", rejected(row, e, "workspace already created"));
          return;
        }
        const names = mvrWrite([], e, str(p, "name"), ctx);
        ctx.put("rm_workspace", {
          id: ws,
          name: str(p, "name"),
          names,
          nameConflict: false,
          createdBy: e.header.actor,
          createdEvent: e.id,
          lastEvent: e.id,
        });
        return;
      }
      case "workspace.renamed": {
        if (!row) return;
        const names = mvrWrite(candidates(row, "names"), e, str(p, "name"), ctx);
        const name = agreed(names);
        ctx.put("rm_workspace", {
          ...row,
          names,
          name: name ?? row["name"] ?? null,
          nameConflict: name === null,
          lastEvent: e.id,
        });
        return;
      }
      case "workspace.device.admitted": {
        const device = str(p, "device");
        const prev = ctx.get("rm_devices", device);
        const roles = [
          ...new Set([
            ...((prev?.["roles"] as string[] | undefined) ?? []),
            ...(p["roles"] as string[]),
          ]),
        ].sort();
        ctx.put("rm_devices", {
          id: device,
          actor: str(p, "actor"),
          label: str(p, "label"),
          roles,
          state: prev?.["state"] === "removed" ? "removed" : "admitted",
          admittedBy: e.header.actor,
          admittedEvent: e.id,
          lastEvent: e.id,
        });
        return;
      }
      case "workspace.device.removed": {
        const device = str(p, "device");
        const prev = ctx.get("rm_devices", device);
        ctx.put("rm_devices", {
          ...(prev ?? { id: device, actor: null, label: null, roles: [] }),
          id: device,
          state: "removed",
          removedBy: e.header.actor,
          reason: str(p, "reason"),
          lastEvent: e.id,
        });
        return;
      }
      case "workspace.site.defined": {
        const siteId = str(p, "siteId");
        const prev = ctx.get("rm_sites", siteId);
        const names = mvrWrite(candidates(prev, "names"), e, str(p, "name"), ctx);
        const name = agreed(names);
        ctx.put("rm_sites", {
          id: siteId,
          names,
          name: name ?? prev?.["name"] ?? str(p, "name"),
          nameConflict: name === null,
          lastEvent: e.id,
        });
        return;
      }
    }
  },
};

// ------------------------------------------------------------------ assets

/** Most restrictive first: while concurrent status decisions disagree, the asset is treated as the worst. */
const STATUS_RESTRICTION = ["out_of_service", "degraded", "operational"];

export const assetProjector: Projector = {
  name: "assets",
  version: 1,
  tables: ["rm_assets"],
  indexes: { rm_assets: ["siteId", "status"] },
  handles: [
    "asset.registered",
    "asset.renamed",
    "asset.relocated",
    "asset.status.set",
    "asset.retired",
  ],
  apply(e, ctx) {
    const p = e.payload;
    const id = e.header.agg.id;
    const row = ctx.get("rm_assets", id);
    if (e.header.type === "asset.registered") {
      if (row) {
        ctx.put("rm_assets", rejected(row, e, "asset already registered"));
        return;
      }
      ctx.put("rm_assets", {
        id,
        kind: str(p, "kind"),
        name: str(p, "name"),
        names: mvrWrite([], e, str(p, "name"), ctx),
        nameConflict: false,
        siteId: str(p, "siteId"),
        sites: mvrWrite([], e, str(p, "siteId"), ctx),
        siteConflict: false,
        status: "operational",
        statuses: [],
        statusConflict: false,
        statusReason: "",
        retired: false,
        registeredBy: e.header.actor,
        lastEvent: e.id,
      });
      return;
    }
    if (!row) return; // causally impossible for honest writers: the aggregate must be in the writer's past
    if (row["retired"] === true) {
      ctx.put("rm_assets", rejected(row, e, "asset is retired"));
      return;
    }
    switch (e.header.type) {
      case "asset.renamed": {
        const names = mvrWrite(candidates(row, "names"), e, str(p, "name"), ctx);
        const name = agreed(names);
        ctx.put("rm_assets", {
          ...row,
          names,
          name: name ?? row["name"] ?? null,
          nameConflict: name === null,
          lastEvent: e.id,
        });
        return;
      }
      case "asset.relocated": {
        const sites = mvrWrite(candidates(row, "sites"), e, str(p, "siteId"), ctx);
        const site = agreed(sites);
        ctx.put("rm_assets", {
          ...row,
          sites,
          siteId: site ?? row["siteId"] ?? null,
          siteConflict: site === null,
          lastEvent: e.id,
        });
        return;
      }
      case "asset.status.set": {
        const statuses = mvrWrite(candidates(row, "statuses"), e, str(p, "status"), ctx);
        const values = distinctValues(statuses).map(String);
        const status = STATUS_RESTRICTION.find((s) => values.includes(s)) ?? "operational";
        ctx.put("rm_assets", {
          ...row,
          statuses,
          status,
          statusConflict: values.length > 1,
          statusReason: str(p, "reason"),
          lastEvent: e.id,
        });
        return;
      }
      case "asset.retired":
        ctx.put("rm_assets", {
          ...row,
          retired: true,
          retiredReason: str(p, "reason"),
          lastEvent: e.id,
        });
        return;
    }
  },
};

// ------------------------------------------------------------------ tasks

const TASK_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  open: ["assigned", "in_progress", "cancelled"],
  assigned: ["in_progress", "cancelled"],
  in_progress: ["blocked", "done", "cancelled"],
  blocked: ["in_progress", "cancelled"],
  done: ["verified", "in_progress"],
  verified: [],
  cancelled: [],
};

export const taskProjector: Projector = {
  name: "tasks",
  version: 1,
  tables: ["rm_tasks"],
  indexes: { rm_tasks: ["status", "siteId", "assignee", "assetId"] },
  handles: ["task.created", "task.assigned", "task.status.changed", "task.checklist.completed"],
  apply(e, ctx) {
    const p = e.payload;
    const id = e.header.agg.id;
    const row = ctx.get("rm_tasks", id);
    if (e.header.type === "task.created") {
      if (row) {
        ctx.put("rm_tasks", rejected(row, e, "task already created"));
        return;
      }
      ctx.put("rm_tasks", {
        id,
        title: str(p, "title"),
        siteId: str(p, "siteId"),
        assetId: (p["assetId"] as string | null) ?? null,
        priority: str(p, "priority"),
        schema: e.header.schema,
        status: "open",
        assignee: null,
        assignees: [],
        assignmentConflict: false,
        checklist: [],
        rejected: [],
        rejectedCount: 0,
        createdBy: e.header.actor,
        lastEvent: e.id,
      });
      return;
    }
    if (!row) return;
    switch (e.header.type) {
      case "task.assigned": {
        if (TASK_TRANSITIONS[asText(row["status"])]?.length === 0) {
          ctx.put("rm_tasks", rejected(row, e, `task is ${asText(row["status"])}`));
          return;
        }
        const assignees = mvrWrite(candidates(row, "assignees"), e, str(p, "assignee"), ctx);
        const assignee = agreed(assignees);
        ctx.put("rm_tasks", {
          ...row,
          assignees,
          assignee,
          assignmentConflict: assignee === null,
          status: row["status"] === "open" ? "assigned" : (row["status"] ?? "open"),
          lastEvent: e.id,
        });
        return;
      }
      case "task.status.changed": {
        const from = str(p, "from");
        const to = str(p, "to");
        const actual = asText(row["status"]);
        if (actual !== from) {
          ctx.put("rm_tasks", {
            ...rejected(row, e, "stale transition: task state changed concurrently", {
              from,
              to,
              actual,
            }),
            statusConflict: true,
          });
          return;
        }
        if (!(TASK_TRANSITIONS[from] ?? []).includes(to)) {
          ctx.put(
            "rm_tasks",
            rejected(row, e, `transition ${from} -> ${to} is not allowed`, { from, to, actual }),
          );
          return;
        }
        ctx.put("rm_tasks", { ...row, status: to, statusConflict: false, lastEvent: e.id });
        return;
      }
      case "task.checklist.completed": {
        const itemId = str(p, "itemId");
        const list = (
          (row["checklist"] as { itemId: string; label: string; by: string[] }[] | undefined) ?? []
        ).map((i) => ({ ...i, by: [...i.by] }));
        const existing = list.find((i) => i.itemId === itemId);
        if (existing) existing.by = [...new Set([...existing.by, e.header.actor])].sort();
        else list.push({ itemId, label: str(p, "label"), by: [e.header.actor] });
        list.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
        ctx.put("rm_tasks", { ...row, checklist: list, lastEvent: e.id });
        return;
      }
    }
  },
};

// ------------------------------------------------------------------ inspections

export const inspectionProjector: Projector = {
  name: "inspections",
  version: 1,
  tables: ["rm_inspections"],
  indexes: { rm_inspections: ["assetId", "state"] },
  handles: [
    "inspection.scheduled",
    "inspection.finding.recorded",
    "inspection.result.decided",
    "inspection.closed",
  ],
  apply(e, ctx) {
    const p = e.payload;
    const id = e.header.agg.id;
    const row = ctx.get("rm_inspections", id);
    if (e.header.type === "inspection.scheduled") {
      if (row) {
        ctx.put("rm_inspections", rejected(row, e, "inspection already scheduled"));
        return;
      }
      ctx.put("rm_inspections", {
        id,
        assetId: str(p, "assetId"),
        title: str(p, "title"),
        state: "scheduled",
        findings: [],
        maxFindingSeverity: 0,
        result: null,
        results: [],
        rejected: [],
        rejectedCount: 0,
        lastEvent: e.id,
      });
      return;
    }
    if (!row) return;
    if (row["state"] === "closed") {
      ctx.put("rm_inspections", rejected(row, e, "inspection is closed"));
      return;
    }
    switch (e.header.type) {
      case "inspection.finding.recorded": {
        const findings = ((row["findings"] as { findingId: string }[] | undefined) ?? []).slice();
        if (!findings.some((f) => f.findingId === str(p, "findingId"))) {
          findings.push({
            findingId: str(p, "findingId"),
            severity: Number(p["severity"]),
            text: str(p, "text"),
            by: e.header.actor,
          } as { findingId: string });
          findings.sort((a, b) =>
            a.findingId < b.findingId ? -1 : a.findingId > b.findingId ? 1 : 0,
          );
        }
        ctx.put("rm_inspections", {
          ...row,
          findings: findings,
          maxFindingSeverity: Math.max(Number(row["maxFindingSeverity"]), Number(p["severity"])),
          lastEvent: e.id,
        });
        return;
      }
      case "inspection.result.decided": {
        const results = mvrWrite(candidates(row, "results"), e, str(p, "result"), ctx);
        const result = agreed(results);
        ctx.put("rm_inspections", {
          ...row,
          results,
          result,
          state: result === null ? "disputed" : "decided",
          lastEvent: e.id,
        });
        return;
      }
      case "inspection.closed": {
        if (row["state"] !== "decided") {
          ctx.put(
            "rm_inspections",
            rejected(
              row,
              e,
              row["state"] === "disputed"
                ? "result is disputed; decide again with every candidate in view"
                : "no result decided",
            ),
          );
          return;
        }
        ctx.put("rm_inspections", {
          ...row,
          state: "closed",
          closedBy: e.header.actor,
          lastEvent: e.id,
        });
        return;
      }
    }
  },
};

// ------------------------------------------------------------------ incidents

const INCIDENT_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  declared: ["acknowledged", "mitigating", "resolved"],
  acknowledged: ["mitigating", "resolved"],
  mitigating: ["resolved"],
  resolved: ["mitigating", "closed"],
  closed: [],
};

export const incidentProjector: Projector = {
  name: "incidents",
  version: 1,
  tables: ["rm_incidents"],
  indexes: { rm_incidents: ["state", "severity", "assetId"] },
  handles: [
    "incident.declared",
    "incident.severity.changed",
    "incident.state.changed",
    "incident.note.added",
  ],
  apply(e, ctx) {
    const p = e.payload;
    const id = e.header.agg.id;
    const row = ctx.get("rm_incidents", id);
    if (e.header.type === "incident.declared") {
      if (row) {
        ctx.put("rm_incidents", rejected(row, e, "incident already declared"));
        return;
      }
      ctx.put("rm_incidents", {
        id,
        title: str(p, "title"),
        assetId: (p["assetId"] as string | null) ?? null,
        severity: Number(p["severity"]),
        severities: mvrWrite([], e, Number(p["severity"]), ctx),
        severityConflict: false,
        state: "declared",
        notes: [],
        notesCount: 0,
        rejected: [],
        rejectedCount: 0,
        declaredBy: e.header.actor,
        lastEvent: e.id,
      });
      return;
    }
    if (!row) return;
    if (row["state"] === "closed" && e.header.type !== "incident.note.added") {
      ctx.put("rm_incidents", rejected(row, e, "incident is closed"));
      return;
    }
    switch (e.header.type) {
      case "incident.severity.changed": {
        const severities = mvrWrite(candidates(row, "severities"), e, Number(p["severity"]), ctx);
        const values = distinctValues(severities).map(Number);
        ctx.put("rm_incidents", {
          ...row,
          severities,
          severity: Math.max(...values),
          severityConflict: values.length > 1,
          lastEvent: e.id,
        });
        return;
      }
      case "incident.state.changed": {
        const from = str(p, "from");
        const to = str(p, "to");
        const actual = asText(row["state"]);
        if (actual !== from) {
          ctx.put(
            "rm_incidents",
            rejected(row, e, "stale transition: incident state changed concurrently", {
              from,
              to,
              actual,
            }),
          );
          return;
        }
        if (!(INCIDENT_TRANSITIONS[from] ?? []).includes(to)) {
          ctx.put(
            "rm_incidents",
            rejected(row, e, `transition ${from} -> ${to} is not allowed`, { from, to, actual }),
          );
          return;
        }
        ctx.put("rm_incidents", { ...row, state: to, lastEvent: e.id });
        return;
      }
      case "incident.note.added": {
        const { list, count } = log(row, "notes", {
          noteId: str(p, "noteId"),
          text: str(p, "text"),
          by: e.header.actor,
          event: e.id,
        });
        ctx.put("rm_incidents", { ...row, notes: list, notesCount: count, lastEvent: e.id });
        return;
      }
    }
  },
};

export const DEFAULT_PROJECTORS: readonly Projector[] = [
  workspaceProjector,
  assetProjector,
  taskProjector,
  inspectionProjector,
  incidentProjector,
];
