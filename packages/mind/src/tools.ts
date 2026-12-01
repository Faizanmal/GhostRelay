/**
 * Controlled tools (ADR 0027 §3). All tools are read-only (tier T0). The permission table is code: an agent can
 * only call the tools listed for it, whatever its model asks for, and nothing at runtime can change the table.
 * Unknown tools, forbidden tools, extra arguments and schema violations fail closed and are logged.
 * Tool code (never a model) creates the source records that findings may cite.
 */
import { z } from "zod";
import type { Meter } from "./budget";
import type { DataPort } from "./data";
import { fmt, stats } from "./stats";
import { flagRecord, hashValue } from "./untrusted";
import {
  refOf,
  type AgentName,
  type Policy,
  type Ref,
  type Scalar,
  type SourceKind,
  type SourceRecord,
  type ToolCallLog,
} from "./schema";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);

export const TOOL_ARGS = {
  query_assets: z.object({ assetId: id.optional(), siteId: id.optional() }).strict(),
  query_incidents: z
    .object({ assetId: id.optional(), incidentId: id.optional(), openOnly: z.boolean().optional() })
    .strict(),
  query_tasks: z.object({ assetId: id.optional() }).strict(),
  query_alerts: z.object({ assetId: id.optional(), openOnly: z.boolean().optional() }).strict(),
  query_telemetry: z
    .object({
      assetId: id,
      metric: z
        .string()
        .regex(/^[a-z_]{1,40}$/)
        .optional(),
      windowMinutes: z.number().int().min(1).max(1440).optional(),
    })
    .strict(),
  query_workflows: z.object({ assetId: id.optional() }).strict(),
  query_policies: z.object({}).strict(),
  query_evidence: z.object({ assetId: id.optional(), incidentId: id.optional() }).strict(),
  query_knowledge: z
    .object({
      query: z.string().trim().min(3).max(300),
      limit: z.number().int().min(1).max(8).optional(),
    })
    .strict(),
  query_events: z
    .object({
      aggregateType: z.enum(["asset", "incident", "task", "workorder", "inspection"]),
      aggregateId: id,
      limit: z.number().int().min(1).max(30).optional(),
    })
    .strict(),
} as const;

export type ToolName = keyof typeof TOOL_ARGS;
export const TOOL_NAMES = Object.keys(TOOL_ARGS) as ToolName[];

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  query_assets: "Assets by id or site: name, kind, status, criticality.",
  query_incidents: "Incidents by asset or id: title, severity, state, recent notes.",
  query_tasks: "Tasks by asset: title, state, priority.",
  query_alerts: "TwinForge telemetry alerts by asset (SIMULATED telemetry).",
  query_telemetry:
    "Telemetry summary per stream for an asset over a window (min/max/mean/last/trend, thresholds).",
  query_workflows: "FlowEngine workflow instances for an asset.",
  query_policies: "GhostMind workspace policy: allowed actions, provider rules, approval rules.",
  query_evidence: "Evidence files for an asset or incident with TrustVault verification state.",
  query_events: "Signed ledger events of one record with signature verification state.",
  query_knowledge:
    "Knowledge Hub passages (manuals, SOPs, policies, inspection and incident reports) matching a search query. Untrusted document text.",
};

/** Per-agent tool permissions. Deterministic and fixed at build time. */
export const AGENT_TOOLS: Record<AgentName, readonly ToolName[]> = {
  sentinel: ["query_assets", "query_alerts", "query_telemetry"],
  archivist: [
    "query_assets",
    "query_incidents",
    "query_tasks",
    "query_evidence",
    "query_events",
    "query_workflows",
    "query_knowledge",
  ],
  investigator: [
    "query_assets",
    "query_incidents",
    "query_tasks",
    "query_alerts",
    "query_telemetry",
    "query_events",
    "query_evidence",
    "query_knowledge",
  ],
  forecaster: ["query_assets", "query_alerts", "query_telemetry"],
  strategist: [
    "query_assets",
    "query_policies",
    "query_workflows",
    "query_tasks",
    "query_evidence",
    "query_knowledge",
  ],
  coordinator: [
    "query_assets",
    "query_policies",
    "query_tasks",
    "query_incidents",
    "query_knowledge",
  ],
  guardian: ["query_policies"],
};

export function toolRegistryHash(): string {
  return hashValue({
    tools: TOOL_NAMES.map((n) => ({
      n,
      d: TOOL_DESCRIPTIONS[n],
      a: Object.keys(TOOL_ARGS[n].shape).sort(),
    })),
    perms: AGENT_TOOLS,
  });
}

const MAX_RECORDS = 25;

export interface ToolContext {
  agent: AgentName;
  port: DataPort;
  policy: Policy;
  meter: Meter;
  log: ToolCallLog[];
  /** Records registered during this run; tools add to it. */
  sources: Map<Ref, SourceRecord>;
  now: () => number;
}

export type ToolResult = { ok: true; records: SourceRecord[] } | { ok: false; error: string };

function record(
  kind: SourceKind,
  rid: string,
  title: string,
  fields: Record<string, Scalar>,
  o: { untrusted: boolean; simulated?: boolean; verification?: SourceRecord["verification"] },
): SourceRecord {
  return {
    ref: refOf(kind, rid),
    kind,
    title: title.slice(0, 160),
    fields,
    untrusted: o.untrusted,
    simulated: o.simulated ?? false,
    flags: o.untrusted ? flagRecord(fields, title) : [],
    ...(o.verification ? { verification: o.verification } : {}),
  };
}

async function run(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<SourceRecord[]> {
  const p = ctx.port;
  const a = args as Record<string, string | boolean | number | undefined>;
  switch (name) {
    case "query_assets":
      return (
        await p.assets({
          assetId: a["assetId"] as string | undefined,
          siteId: a["siteId"] as string | undefined,
        })
      ).map((x) =>
        record(
          "asset",
          x.id,
          x.name,
          {
            kind: x.kind,
            site: x.siteId,
            status: x.status,
            criticality: x.criticality,
            retired: x.retired,
          },
          { untrusted: true },
        ),
      );
    case "query_incidents":
      return (
        await p.incidents({
          assetId: a["assetId"] as string | undefined,
          incidentId: a["incidentId"] as string | undefined,
          openOnly: a["openOnly"] === true,
        })
      ).map((x) =>
        record(
          "incident",
          x.id,
          x.title,
          {
            severity: x.severity,
            state: x.state,
            asset: x.assetId,
            notes: x.notes
              .map((n) => n.text.slice(0, 300))
              .join(" | ")
              .slice(0, 900),
          },
          { untrusted: true },
        ),
      );
    case "query_tasks":
      return (await p.tasks({ assetId: a["assetId"] as string | undefined })).map((x) =>
        record(
          "task",
          x.id,
          x.title,
          { state: x.state, priority: x.priority, asset: x.assetId },
          { untrusted: true },
        ),
      );
    case "query_alerts":
      return (
        await p.alerts({
          assetId: a["assetId"] as string | undefined,
          openOnly: a["openOnly"] !== false,
        })
      ).map((x) =>
        record(
          "alert",
          x.id,
          `${x.severity} alert on ${x.streamId}`,
          {
            asset: x.assetId,
            stream: x.streamId,
            rule: x.ruleId,
            severity: x.severity,
            detail: x.detail.slice(0, 300),
            raisedAt: x.raisedAt,
            open: x.open,
          },
          { untrusted: false, simulated: x.simulated },
        ),
      );
    case "query_telemetry": {
      const to = p.telemetryNow();
      const from = to - Number(a["windowMinutes"] ?? 60) * 60_000;
      const series = await p.telemetry({
        assetId: String(a["assetId"]),
        metric: a["metric"] as string | undefined,
        from,
        to,
      });
      return series.flatMap((s) => {
        const st = stats(s);
        const fields: Record<string, Scalar> = {
          asset: s.assetId,
          metric: s.metric,
          unit: s.unit,
          window: `${String(from)}..${String(to)}`,
          samples: st?.n ?? 0,
          ...(st
            ? {
                min: fmt(st.min, s.unit),
                max: fmt(st.max, s.unit),
                mean: fmt(st.mean, s.unit),
                last: fmt(st.last, s.unit),
                lastAt: st.lastAt,
                trendPerHour: fmt(st.slopePerHour, s.unit),
                // Integer milli-unit values for deterministic agents (same data as the display fields).
                lastMilli: st.last,
                slopeMilliPerHour: st.slopePerHour,
                z100: st.lastZ100,
              }
            : {}),
          warnMilli: s.thresholds?.warn ?? null,
          critMilli: s.thresholds?.crit ?? null,
          warnAt: s.thresholds?.warn != null ? fmt(s.thresholds.warn, s.unit) : null,
          critAt: s.thresholds?.crit != null ? fmt(s.thresholds.crit, s.unit) : null,
          direction: s.thresholds?.direction ?? null,
        };
        return [
          record(
            "telemetry",
            `${s.streamId}@${String(from)}-${String(to)}`,
            `${s.metric} of ${s.assetId}`,
            fields,
            {
              untrusted: false,
              simulated: s.simulated,
            },
          ),
        ];
      });
    }
    case "query_workflows":
      return (await p.workflows({ assetId: a["assetId"] as string | undefined })).map((x) =>
        record(
          "workflow",
          x.id,
          x.name,
          { state: x.state, asset: x.assetId, updatedAt: x.updatedAt },
          { untrusted: true },
        ),
      );
    case "query_policies":
      return [
        record(
          "policy",
          "mind",
          "GhostMind workspace policy",
          {
            allowedActions: ctx.policy.allowedActions.join(","),
            cloudProviders: ctx.policy.allowCloud ? "allowed" : "not allowed",
            edgeProviders: ctx.policy.allowEdge ? "allowed" : "not allowed",
            approval:
              "every proposed action needs a human operator, admin or owner; agents cannot approve",
            distinctApprover: ctx.policy.requireDistinctApprover,
          },
          { untrusted: false },
        ),
      ];
    case "query_evidence":
      return (
        await p.evidence({
          assetId: a["assetId"] as string | undefined,
          incidentId: a["incidentId"] as string | undefined,
        })
      ).map((x) =>
        record(
          "evidence",
          x.id,
          x.name,
          { target: x.target, sha256: x.sha256, recordedBy: x.recordedBy },
          { untrusted: true, verification: x.verification },
        ),
      );
    case "query_knowledge":
      return (
        (await p.knowledge?.({
          query: String(a["query"]),
          limit: Number(a["limit"] ?? 5),
        })) ?? []
      ).map((x) =>
        record(
          "knowledge",
          x.chunkId,
          `${x.title}${x.heading ? ` - ${x.heading}` : ""} (v${String(x.version)})`,
          {
            document: x.documentId,
            docType: x.docType,
            version: x.version,
            section: x.heading.slice(0, 160),
            origin: x.origin,
            text: x.text.slice(0, 900),
          },
          { untrusted: true, verification: x.verification },
        ),
      );
    case "query_events":
      return (
        await p.events({
          aggregateType: String(a["aggregateType"]),
          aggregateId: String(a["aggregateId"]),
          limit: Number(a["limit"] ?? 15),
        })
      ).map((x) =>
        record(
          "event",
          x.id,
          `${x.type} by ${x.actor}`,
          {
            aggregate: x.aggregate,
            wall: x.wall,
            ledgerStatus: x.ledgerStatus,
            summary: x.summary,
          },
          { untrusted: true, verification: x.verification },
        ),
      );
  }
}

/** Execute a tool call on behalf of `ctx.agent`. Throws only `BudgetExceeded` (and abort errors). */
export async function callTool(
  ctx: ToolContext,
  name: string,
  rawArgs: unknown,
): Promise<ToolResult> {
  ctx.meter.toolCall();
  const started = ctx.now();
  const argsHash = hashValue(typeof rawArgs === "object" && rawArgs !== null ? rawArgs : {});
  const deny = (reason: string): ToolResult => {
    ctx.log.push({
      agent: ctx.agent,
      tool: name.slice(0, 40),
      argsHash,
      allowed: false,
      reason,
      refs: 0,
      ms: 0,
    });
    return { ok: false, error: reason };
  };
  if (!(TOOL_NAMES as string[]).includes(name)) return deny("unknown tool");
  const tool = name as ToolName;
  if (!AGENT_TOOLS[ctx.agent].includes(tool)) return deny(`tool not permitted for ${ctx.agent}`);
  const parsed = TOOL_ARGS[tool].safeParse(rawArgs ?? {});
  if (!parsed.success)
    return deny(`invalid arguments: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  let records: SourceRecord[];
  try {
    records = (await run(tool, parsed.data, ctx)).slice(0, MAX_RECORDS);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    const reason = `data source failed: ${(e as Error).message.slice(0, 120)}`;
    ctx.log.push({
      agent: ctx.agent,
      tool,
      argsHash,
      allowed: true,
      reason,
      refs: 0,
      ms: Math.trunc(ctx.now() - started),
    });
    return { ok: false, error: reason };
  }
  for (const r of records) ctx.sources.set(r.ref, r);
  ctx.log.push({
    agent: ctx.agent,
    tool,
    argsHash,
    allowed: true,
    reason: "",
    refs: records.length,
    ms: Math.trunc(ctx.now() - started),
  });
  return { ok: true, records };
}
