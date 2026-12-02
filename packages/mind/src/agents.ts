/**
 * The seven GhostMind agents (ADR 0027 §2).
 *
 * Deterministic (no model, work during outages): Sentinel, Archivist, Forecaster, Guardian.
 * Model-assisted with a bounded tool loop: Investigator, Strategist, Coordinator. When no permitted provider
 * produces valid output they degrade: Strategist and Coordinator fall back to labeled rule-based output, the
 * Investigator records that it could not run. Nothing is fabricated.
 */
import { z } from "zod";
import { BudgetExceeded, type Meter } from "./budget";
import { checkClaims, checkPlan, checkRefs, checkTimeline, findingId } from "./claims";
import { describeIssues, parseModelJson } from "./output";
import { SYSTEM_PROMPTS, type ModelAgent } from "./prompts";
import { ProviderError, policyBlocks, type ChatProvider } from "./providers";
import {
  ActionSchema,
  AGENT_INFO,
  refOf,
  type Action,
  type AgentName,
  type Finding,
  type FindingKind,
  type GuardianVerdict,
  type PlanStep,
  type Policy,
  type Proposal,
  type ProviderAttempt,
  type Ref,
  type RejectedClaim,
  type RiskEstimate,
  type RunRequest,
  type SourceRecord,
  type TimelineEntry,
} from "./schema";
import { fmt, timeToCross } from "./stats";
import { AGENT_TOOLS, TOOL_DESCRIPTIONS, callTool, type ToolContext } from "./tools";
import { dataBlock, hashValue, injectionFlags, neutralize } from "./untrusted";

export interface Anomaly {
  assetId: string;
  metric: string;
  severity: "warn" | "crit";
  refs: Ref[];
  summary: string;
}

/** Read-only view of the run state given to an agent. */
export interface RunView {
  runId: string;
  request: RunRequest;
  policy: Policy;
  findings: readonly Finding[];
  anomalies: readonly Anomaly[];
  timeline: readonly TimelineEntry[];
  plan: readonly PlanStep[];
  risk: RiskEstimate | null;
  proposals: readonly Proposal[];
  /** `agent/tool: reason` for every refused tool call so far. */
  refusedToolCalls: readonly string[];
}

/** Mutable per-node context. Accumulators survive a budget stop so partial results are kept. */
export interface AgentIO {
  agent: AgentName;
  meter: Meter;
  tools: ToolContext;
  providers: readonly ChatProvider[];
  signal?: AbortSignal | undefined;
  attempts: ProviderAttempt[];
  findings: Finding[];
  rejected: RejectedClaim[];
  notes: string[];
  degraded: boolean;
  now: () => number;
}

export interface AgentOutput {
  anomalies?: Anomaly[];
  timeline?: TimelineEntry[];
  plan?: PlanStep[];
  risk?: RiskEstimate | null;
  proposals?: Proposal[];
}

const sources = (io: AgentIO) => io.tools.sources;
const known = (io: AgentIO) => new Set<string>(sources(io).keys());

function rule(
  io: AgentIO,
  kind: FindingKind,
  statement: string,
  refs: Ref[],
  confidence: Finding["confidence"] = null,
): void {
  const s = neutralize(statement).replace(/\s+/g, " ").trim().slice(0, 600);
  if (io.findings.some((f) => f.statement === s)) return;
  io.findings.push({
    id: findingId(io.agent, s, refs),
    agent: io.agent,
    kind,
    statement: s,
    refs,
    confidence: kind === "hypothesis" ? (confidence ?? "low") : null,
    origin: "rule",
  });
}

const num = (r: SourceRecord, k: string): number | null => {
  const v = r.fields[k];
  return typeof v === "number" && Number.isSafeInteger(v) ? v : null;
};
const txt = (r: SourceRecord, k: string): string => {
  const v = r.fields[k];
  return typeof v === "string" ? v : v === null || v === undefined ? "" : String(v);
};
const quote = (s: string, max = 80) =>
  `"${neutralize(s).replace(/\s+/g, " ").trim().slice(0, max)}"`;
const simTag = (r: SourceRecord) => (r.simulated ? " (SIMULATED telemetry)" : "");

async function tool(
  io: AgentIO,
  name: string,
  args: Record<string, unknown>,
): Promise<SourceRecord[]> {
  const r = await callTool(io.tools, name, args);
  if (!r.ok) io.notes.push(`${name}: ${r.error}`);
  return r.ok ? r.records : [];
}

async function assetsInScope(view: RunView, io: AgentIO): Promise<string[]> {
  if (view.request.assetId) return [view.request.assetId];
  if (view.request.incidentId) {
    const inc = await tool(io, "query_incidents", { incidentId: view.request.incidentId });
    const a = inc[0] ? txt(inc[0], "asset") : "";
    if (a) return [a];
  }
  const alerts = await tool(io, "query_alerts", { openOnly: true });
  return [...new Set(alerts.map((a) => txt(a, "asset")).filter(Boolean))].slice(0, 5);
}

// ------------------------------------------------------------------ Sentinel (deterministic)

export async function sentinel(view: RunView, io: AgentIO): Promise<AgentOutput> {
  const anomalies: Anomaly[] = [];
  const assets = await assetsInScope(view, io);
  if (!assets.length) {
    rule(
      io,
      "uncertainty",
      "No asset was named and no open alerts exist, so there is nothing to analyze.",
      [],
    );
    return { anomalies };
  }
  for (const assetId of assets) {
    const [asset] = await tool(io, "query_assets", { assetId });
    if (!asset) {
      rule(io, "uncertainty", `Asset ${assetId} is not in this workspace's asset register.`, []);
      continue;
    }
    const alerts = await tool(io, "query_alerts", { assetId, openOnly: true });
    for (const a of alerts) {
      const sev = txt(a, "severity");
      rule(
        io,
        "observation",
        `Open ${sev} alert on ${txt(a, "stream")}: ${txt(a, "detail")}${simTag(a)}.`,
        [a.ref, asset.ref],
      );
      if (sev === "warn" || sev === "crit")
        anomalies.push({
          assetId,
          metric: txt(a, "stream").split(".").pop() ?? "",
          severity: sev,
          refs: [a.ref, asset.ref],
          summary: txt(a, "detail"),
        });
    }
    const series = await tool(io, "query_telemetry", { assetId, windowMinutes: 60 });
    if (!series.length || series.every((s) => num(s, "samples") === 0)) {
      rule(io, "uncertainty", `No telemetry for ${asset.title} in the last 60 minutes.`, [
        asset.ref,
      ]);
      continue;
    }
    for (const s of series) {
      const last = num(s, "lastMilli");
      if (last === null) continue;
      const crit = num(s, "critMilli");
      const warn = num(s, "warnMilli");
      const above = txt(s, "direction") !== "below";
      const beyond = (lim: number | null) => lim !== null && (above ? last >= lim : last <= lim);
      const metric = txt(s, "metric");
      if (beyond(crit)) {
        rule(
          io,
          "observation",
          `${metric} of ${asset.title} is ${txt(s, "last")}, beyond the critical threshold ${txt(s, "critAt")}${simTag(s)}.`,
          [s.ref, asset.ref],
        );
        anomalies.push({
          assetId,
          metric,
          severity: "crit",
          refs: [s.ref, asset.ref],
          summary: `${metric} ${txt(s, "last")} (critical ${txt(s, "critAt")})`,
        });
      } else if (beyond(warn)) {
        rule(
          io,
          "observation",
          `${metric} of ${asset.title} is ${txt(s, "last")}, beyond the warning threshold ${txt(s, "warnAt")}${simTag(s)}.`,
          [s.ref, asset.ref],
        );
        anomalies.push({
          assetId,
          metric,
          severity: "warn",
          refs: [s.ref, asset.ref],
          summary: `${metric} ${txt(s, "last")} (warning ${txt(s, "warnAt")})`,
        });
      }
      const z = num(s, "z100");
      if (z !== null && Math.abs(z) >= 300 && !beyond(warn))
        rule(
          io,
          "observation",
          `${metric} of ${asset.title} is ${(Math.abs(z) / 100).toFixed(1)} standard deviations from its 60-minute mean${simTag(s)}.`,
          [s.ref],
        );
    }
  }
  if (!anomalies.length)
    rule(
      io,
      "observation",
      "No telemetry threshold is exceeded and no warning or critical alert is open for the assets in scope.",
      [...sources(io).keys()].filter((r) => r.startsWith("telemetry:")).slice(0, 5),
    );
  return { anomalies: dedupeAnomalies(anomalies) };
}

function dedupeAnomalies(list: Anomaly[]): Anomaly[] {
  const out = new Map<string, Anomaly>();
  for (const a of list) {
    const k = `${a.assetId}:${a.metric}`;
    const cur = out.get(k);
    if (!cur || (cur.severity === "warn" && a.severity === "crit")) out.set(k, a);
  }
  return [...out.values()];
}

// ------------------------------------------------------------------ Archivist (deterministic)

/**
 * Knowledge Hub lookup built only from tool-returned records (asset names and kinds, anomaly metrics, incident
 * titles), never from model output. Findings cite the passages; their text stays untrusted data.
 */
async function relatedKnowledge(view: RunView, io: AgentIO): Promise<void> {
  const known = [...sources(io).values()];
  const terms = [
    ...known.filter((r) => r.kind === "asset").flatMap((r) => [r.title, txt(r, "kind")]),
    ...view.anomalies.map((a) => a.metric),
    ...known.filter((r) => r.kind === "incident").map((r) => r.title),
  ]
    .map((s) => neutralize(s).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const query = [...new Set(terms)].join(" ").slice(0, 300);
  if (query.length < 3) return;
  const passages = await tool(io, "query_knowledge", { query, limit: 5 });
  if (!passages.length) {
    rule(
      io,
      "uncertainty",
      "No Knowledge Hub passage matched the assets or incident in scope.",
      [],
    );
    return;
  }
  for (const p of passages.slice(0, 3))
    rule(
      io,
      "observation",
      `Knowledge Hub passage ${quote(p.title, 100)} may apply (${txt(p, "docType")}, ${txt(p, "origin")}).`,
      [p.ref],
    );
}

export async function archivist(view: RunView, io: AgentIO): Promise<AgentOutput> {
  const assets = [
    ...new Set(
      [view.request.assetId, ...view.anomalies.map((a) => a.assetId)].filter(
        (x): x is string => !!x,
      ),
    ),
  ].slice(0, 3);
  for (const assetId of assets) {
    const [asset] = await tool(io, "query_assets", { assetId });
    if (asset)
      rule(
        io,
        "observation",
        `Asset ${quote(asset.title)} (${txt(asset, "kind")}) has status ${txt(asset, "status") || "unknown"}.`,
        [asset.ref],
      );
    for (const inc of await tool(io, "query_incidents", { assetId })) {
      rule(
        io,
        "observation",
        `Incident ${quote(inc.title)} is ${txt(inc, "state")} with severity ${txt(inc, "severity")}.`,
        [inc.ref],
      );
      await tool(io, "query_evidence", { incidentId: inc.ref.slice("incident:".length) });
    }
    const tasks = await tool(io, "query_tasks", { assetId });
    const open = tasks.filter((t) => !["done", "verified", "cancelled"].includes(txt(t, "state")));
    if (open.length)
      rule(
        io,
        "observation",
        `${String(open.length)} open task(s) exist for this asset: ${open
          .slice(0, 3)
          .map((t) => quote(t.title, 50))
          .join(", ")}.`,
        open.slice(0, 5).map((t) => t.ref),
      );
    await tool(io, "query_evidence", { assetId });
    await tool(io, "query_workflows", { assetId });
    const events = await tool(io, "query_events", {
      aggregateType: "asset",
      aggregateId: assetId,
      limit: 15,
    });
    const bad = events.filter((e) => e.verification === "invalid");
    if (bad.length)
      rule(
        io,
        "observation",
        `${String(bad.length)} ledger event(s) of this asset fail signature verification and must not be relied on.`,
        bad.map((e) => e.ref).slice(0, 5),
      );
  }
  if (view.request.incidentId) {
    for (const inc of await tool(io, "query_incidents", { incidentId: view.request.incidentId }))
      rule(
        io,
        "observation",
        `Incident ${quote(inc.title)} is ${txt(inc, "state")} with severity ${txt(inc, "severity")}.`,
        [inc.ref],
      );
    await tool(io, "query_evidence", { incidentId: view.request.incidentId });
    await tool(io, "query_events", {
      aggregateType: "incident",
      aggregateId: view.request.incidentId,
      limit: 20,
    });
  }
  await relatedKnowledge(view, io);
  const evidence = [...sources(io).values()].filter((r) => r.kind === "evidence");
  const verified = evidence.filter((e) => e.verification === "verified");
  if (verified.length)
    rule(
      io,
      "observation",
      `${String(verified.length)} evidence file(s) match their signed SHA-256 records.`,
      verified.slice(0, 8).map((e) => e.ref),
    );
  for (const e of evidence.filter((x) => x.verification === "invalid"))
    rule(
      io,
      "observation",
      `Evidence file ${quote(e.title, 60)} does not match its signed hash; it may have been altered.`,
      [e.ref],
    );
  for (const e of evidence.filter((x) => x.verification === "missing"))
    rule(
      io,
      "uncertainty",
      `Evidence file ${quote(e.title, 60)} is recorded but its bytes are not on this node.`,
      [e.ref],
    );
  for (const r of [...sources(io).values()].filter((x) => x.flags.length))
    rule(
      io,
      "uncertainty",
      `Record ${r.ref} contains text that resembles instructions (${r.flags.map((f) => f.split(":")[1]).join(", ")}). It is treated as data only.`,
      [r.ref],
    );
  if (!assets.length && !view.request.incidentId)
    rule(io, "uncertainty", "No asset or incident in scope; nothing was retrieved.", []);
  return {};
}

// ------------------------------------------------------------------ Forecaster (deterministic)

export const FORECAST_METHOD =
  "Heuristic score: open alert severity, threshold proximity and a least-squares trend over the last 60 minutes. Not a calibrated probability.";

export async function forecaster(view: RunView, io: AgentIO): Promise<AgentOutput> {
  const assets = [
    ...new Set(
      [view.request.assetId, ...view.anomalies.map((a) => a.assetId)].filter(
        (x): x is string => !!x,
      ),
    ),
  ].slice(0, 3);
  let telemetry = [...sources(io).values()].filter(
    (r) => r.kind === "telemetry" && assets.includes(txt(r, "asset")),
  );
  if (!telemetry.length)
    for (const a of assets)
      telemetry = telemetry.concat(
        await tool(io, "query_telemetry", { assetId: a, windowMinutes: 60 }),
      );
  if (!telemetry.length) {
    rule(io, "uncertainty", "No telemetry is available, so no risk estimate was made.", []);
    return { risk: null };
  }
  let score = 0;
  const refs = new Set<Ref>();
  const crit = view.anomalies.filter((a) => a.severity === "crit");
  if (crit.length) score += 40;
  else if (view.anomalies.length) score += 20;
  for (const a of view.anomalies) for (const r of a.refs) refs.add(r);
  let horizon: number | null = null;
  let proximity = 0;
  for (const s of telemetry) {
    const last = num(s, "lastMilli");
    const slope = num(s, "slopeMilliPerHour");
    const c = num(s, "critMilli");
    const w = num(s, "warnMilli");
    if (last === null || slope === null) continue;
    const dir = txt(s, "direction") === "below" ? "below" : "above";
    const beyond = (lim: number | null) =>
      lim !== null && (dir === "above" ? last >= lim : last <= lim);
    if (beyond(c)) proximity = Math.max(proximity, 40);
    else if (beyond(w)) proximity = Math.max(proximity, 25);
    if (c !== null) {
      const ttc = timeToCross(
        {
          n: 0,
          min: 0,
          max: 0,
          mean: 0,
          std: 0,
          last,
          lastAt: 0,
          slopePerHour: slope,
          lastZ100: 0,
        },
        c,
        dir,
      );
      if (ttc !== null && ttc > 0 && (horizon === null || ttc < horizon)) {
        horizon = ttc;
        refs.add(s.ref);
        const hours = ttc / 3_600_000;
        const samples = num(s, "samples") ?? 0;
        rule(
          io,
          "hypothesis",
          `If the ${txt(s, "metric")} trend of ${fmt(slope, txt(s, "unit"))} per hour continues, it reaches the critical threshold ${txt(s, "critAt")} in about ${hours < 1 ? `${String(Math.max(1, Math.round(hours * 60)))} minutes` : `${hours.toFixed(1)} hours`}${simTag(s)}.`,
          [s.ref],
          samples >= 30 ? "medium" : "low",
        );
      }
    }
  }
  score += proximity;
  if (horizon !== null)
    score +=
      horizon < 3_600_000 ? 30 : horizon < 6 * 3_600_000 ? 20 : horizon < 24 * 3_600_000 ? 10 : 0;
  for (const a of assets) {
    const rec = sources(io).get(refOf("asset", a));
    const c = rec ? txt(rec, "criticality") : "";
    score += c === "critical" ? 20 : c === "high" ? 15 : c === "medium" ? 8 : 0;
    if (rec && c) refs.add(rec.ref);
  }
  score = Math.min(100, score);
  const level = score >= 75 ? "critical" : score >= 50 ? "high" : score >= 25 ? "moderate" : "low";
  rule(
    io,
    "uncertainty",
    `Risk score ${String(score)}/100 (${level}) is a heuristic. ${FORECAST_METHOD}`,
    [],
  );
  return {
    risk: {
      score,
      level,
      horizonMs: horizon,
      method: FORECAST_METHOD,
      refs: [...refs].slice(0, 10),
    },
  };
}

// ------------------------------------------------------------------ model access

const ToolCallSchema = z
  .object({ tool: z.string().max(40), args: z.record(z.string(), z.unknown()).optional() })
  .strict();
const Envelope = {
  investigator: z
    .object({
      toolCalls: z.array(ToolCallSchema).max(4).optional(),
      timeline: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
      claims: z.array(z.unknown()).max(30).optional(),
    })
    .strict(),
  strategist: z
    .object({
      toolCalls: z.array(ToolCallSchema).max(4).optional(),
      plan: z.array(z.record(z.string(), z.unknown())).max(15).optional(),
      claims: z.array(z.unknown()).max(30).optional(),
    })
    .strict(),
  coordinator: z
    .object({
      toolCalls: z.array(ToolCallSchema).max(4).optional(),
      proposals: z.array(z.unknown()).max(8).optional(),
      claims: z.array(z.unknown()).max(20).optional(),
    })
    .strict(),
};
type EnvelopeOf<A extends ModelAgent> = z.infer<(typeof Envelope)[A]>;

export const MAX_TOOL_ROUNDS = 2;
const MAX_CONTEXT_CHARS = 24_000;
const PER_CALL_TOKENS = 1500;

/**
 * Ask the providers in order until one returns output that passes the agent's schema. One repair attempt per
 * provider. Returns null if none succeeds (every attempt is recorded). Throws `BudgetExceeded` and aborts.
 */
export async function askModel<A extends ModelAgent>(
  io: AgentIO,
  agent: A,
  user: string,
  policy: Policy,
): Promise<EnvelopeOf<A> | null> {
  if (!io.providers.length) {
    io.attempts.push({
      provider: "-",
      kind: "local",
      outcome: "unavailable",
      ms: 0,
      detail: "no model provider is configured",
    });
    return null;
  }
  for (const p of io.providers) {
    const blocked = policyBlocks(p.info, policy);
    if (blocked) {
      io.attempts.push({
        provider: p.info.id,
        kind: p.info.kind,
        outcome: "blocked",
        ms: 0,
        detail: blocked,
      });
      continue;
    }
    let repair = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      io.meter.beforeModelCall();
      const maxTokens = Math.min(PER_CALL_TOKENS, io.meter.remainingTokens());
      if (maxTokens < 64)
        throw new BudgetExceeded(
          "maxTokens",
          "not enough token budget left for another model call",
        );
      const t0 = io.now();
      let text: string;
      try {
        const res = await p.complete({
          system: SYSTEM_PROMPTS[agent],
          user: repair
            ? `${user}\n\nYour previous reply was rejected: ${repair}\nReply again with one valid JSON object.`
            : user,
          maxTokens,
          signal: io.signal,
        });
        io.meter.afterModelCall(res.tokensIn, res.tokensOut, res.estimated);
        text = res.text;
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        io.attempts.push({
          provider: p.info.id,
          kind: p.info.kind,
          outcome: e.outcome,
          ms: Math.trunc(io.now() - t0),
          detail: e.message.slice(0, 200),
        });
        break;
      }
      const ms = Math.trunc(io.now() - t0);
      const parsed = parseModelJson(text);
      if (!parsed.ok) {
        io.attempts.push({
          provider: p.info.id,
          kind: p.info.kind,
          outcome: "invalid-output",
          ms,
          detail: parsed.error,
        });
        repair = parsed.error;
        continue;
      }
      const v = Envelope[agent].safeParse(parsed.value);
      if (!v.success) {
        const detail = describeIssues(v.error.issues);
        io.attempts.push({
          provider: p.info.id,
          kind: p.info.kind,
          outcome: "invalid-output",
          ms,
          detail: detail.slice(0, 200),
        });
        repair = `schema violation: ${detail}`;
        continue;
      }
      io.attempts.push({ provider: p.info.id, kind: p.info.kind, outcome: "ok", ms, detail: "" });
      return v.data as EnvelopeOf<A>;
    }
  }
  return null;
}

function contextFor(view: RunView, io: AgentIO, extra: string[]): string {
  const tools = AGENT_TOOLS[io.agent].map((t) => `- ${t}: ${TOOL_DESCRIPTIONS[t]}`).join("\n");
  const prior = view.findings
    .slice(0, 40)
    .map(
      (f) =>
        `- [${f.agent}/${f.kind}${f.confidence ? `/${f.confidence}` : ""}] ${f.statement} (refs: ${f.refs.join(", ") || "none"})`,
    )
    .join("\n");
  const order = [
    "asset",
    "incident",
    "alert",
    "telemetry",
    "evidence",
    "task",
    "workflow",
    "policy",
    "event",
  ];
  const recs = [...sources(io).values()].sort(
    (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind),
  );
  const blocks: string[] = [];
  let size = 0;
  for (const r of recs) {
    const b = dataBlock(r);
    if (size + b.length > MAX_CONTEXT_CHARS) break;
    blocks.push(b);
    size += b.length;
  }
  return [
    `TASK: ${neutralize(view.request.question)}`,
    `Scope: asset=${view.request.assetId ?? "none"} incident=${view.request.incidentId ?? "none"}`,
    `Tools you may request:\n${tools}`,
    prior ? `PRIOR FINDINGS (validated by GhostMind):\n${prior}` : "PRIOR FINDINGS: none",
    ...extra,
    io.notes.length ? `Tool problems so far: ${io.notes.slice(-5).join("; ")}` : "",
    `DATA (${String(blocks.length)} of ${String(recs.length)} records):\n${blocks.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function modelLoop<A extends ModelAgent>(
  view: RunView,
  io: AgentIO,
  agent: A,
  extra: () => string[],
): Promise<EnvelopeOf<A> | null> {
  for (let round = 0; ; round++) {
    const out = await askModel(io, agent, contextFor(view, io, extra()), view.policy);
    if (!out) return null;
    const calls = out.toolCalls ?? [];
    if (!calls.length) return out;
    if (round >= MAX_TOOL_ROUNDS) {
      io.notes.push(`tool requests after ${String(MAX_TOOL_ROUNDS)} rounds were ignored`);
      return out;
    }
    for (const c of calls.slice(0, 4)) await tool(io, c.tool, c.args ?? {});
  }
}

function degrade(io: AgentIO, what: string): void {
  io.degraded = true;
  const reasons = [
    ...new Set(
      io.attempts.filter((a) => a.outcome !== "ok").map((a) => `${a.provider}: ${a.outcome}`),
    ),
  ].join(", ");
  rule(
    io,
    "uncertainty",
    `${AGENT_INFO[io.agent].title} could not use a model (${reasons || "no provider"}); ${what}`,
    [],
  );
}

function acceptClaims(
  io: AgentIO,
  raw: readonly unknown[] | undefined,
  allowed: readonly FindingKind[],
): void {
  const res = checkClaims(io.agent, raw ?? [], known(io));
  for (const f of res.accepted) {
    if (!allowed.includes(f.kind)) {
      io.rejected.push({
        agent: io.agent,
        kind: f.kind,
        statement: f.statement.slice(0, 200),
        reason: `${io.agent} may not emit ${f.kind} claims`,
      });
      continue;
    }
    io.findings.push(f);
  }
  io.rejected.push(...res.rejected);
}

// ------------------------------------------------------------------ Investigator

export async function investigator(view: RunView, io: AgentIO): Promise<AgentOutput> {
  const out = await modelLoop(view, io, "investigator", () => []);
  if (!out) {
    degrade(
      io,
      "no timeline or hypotheses were produced. The observations of the other agents remain valid.",
    );
    return { timeline: [] };
  }
  acceptClaims(io, out.claims, ["observation", "hypothesis", "uncertainty"]);
  const t = checkTimeline("investigator", out.timeline ?? [], known(io));
  io.rejected.push(...t.rejected);
  return { timeline: t.entries };
}

// ------------------------------------------------------------------ Strategist

export async function strategist(view: RunView, io: AgentIO): Promise<AgentOutput> {
  await tool(io, "query_policies", {});
  const extra = () => [
    view.risk
      ? `RISK: ${String(view.risk.score)}/100 (${view.risk.level}); ${view.risk.method}`
      : "RISK: not estimated",
    view.timeline.length
      ? `TIMELINE:\n${view.timeline.map((e) => `- ${e.text} (refs: ${e.refs.join(", ")})`).join("\n")}`
      : "",
  ];
  const out = await modelLoop(view, io, "strategist", extra);
  if (!out) {
    degrade(io, "a rule-based plan derived from the detected anomalies is shown instead.");
    return { plan: rulePlan(view, io) };
  }
  acceptClaims(io, out.claims, ["recommendation", "uncertainty", "hypothesis"]);
  const p = checkPlan("strategist", out.plan ?? [], known(io));
  io.rejected.push(...p.rejected);
  return { plan: p.steps };
}

function rulePlan(view: RunView, io: AgentIO): PlanStep[] {
  const steps: PlanStep[] = [];
  for (const a of view.anomalies.slice(0, 3)) {
    const asset = refOf("asset", a.assetId);
    const base = sources(io).has(asset) ? [asset] : [];
    steps.push({
      step: steps.length + 1,
      text: `Confirm the ${a.metric} reading on site (${a.summary}) before acting on it.`,
      refs: a.refs,
    });
    steps.push({
      step: steps.length + 1,
      text:
        a.severity === "crit"
          ? `Reduce load on or isolate the equipment per site procedure, then inspect it.`
          : `Schedule an inspection of the equipment.`,
      refs: [...base, ...a.refs].slice(0, 4),
    });
  }
  if (!steps.length)
    rule(io, "uncertainty", "No anomaly was detected, so no rule-based plan was made.", []);
  return steps;
}

// ------------------------------------------------------------------ Coordinator

const ProposalShape = z
  .object({
    action: z.unknown(),
    rationale: z.string().min(1).max(400),
    refs: z.array(z.unknown()).max(10),
  })
  .strict();

export function proposalId(runId: string, action: Action): string {
  return `mp-${hashValue({ runId, action }).slice(0, 24)}`;
}

const PENDING: GuardianVerdict = { verdict: "deny", reasons: ["not yet validated by Guardian"] };

function makeProposal(
  view: RunView,
  io: AgentIO,
  action: Action,
  rationale: string,
  refs: Ref[],
  origin: "rule" | "model",
): Proposal {
  const taint = [...sources(io).values()]
    .filter((r) => r.untrusted && (refs.includes(r.ref) || r.flags.length))
    .map((r) => r.ref);
  return {
    proposalId: proposalId(view.runId, action),
    agent: io.agent,
    origin,
    action,
    paramsHash: hashValue(action),
    rationale: neutralize(rationale).replace(/\s+/g, " ").trim().slice(0, 400),
    refs,
    taint:
      origin === "model"
        ? [...new Set(taint)].slice(0, 20)
        : refs.filter((r) => sources(io).get(r)?.untrusted),
    guardian: PENDING,
  };
}

export async function coordinator(view: RunView, io: AgentIO): Promise<AgentOutput> {
  await tool(io, "query_policies", {});
  const extra = () => [
    view.plan.length
      ? `RECOVERY PLAN:\n${view.plan.map((s) => `${String(s.step)}. ${s.text} (refs: ${s.refs.join(", ")})`).join("\n")}`
      : "RECOVERY PLAN: none",
    `Allowed action kinds by policy: ${view.policy.allowedActions.join(", ") || "none"}`,
  ];
  const out = await modelLoop(view, io, "coordinator", extra);
  if (!out) {
    degrade(io, "rule-based inspection proposals are offered instead.");
    return { proposals: ruleProposals(view, io) };
  }
  acceptClaims(io, out.claims, ["recommendation", "uncertainty"]);
  const proposals: Proposal[] = [];
  for (const raw of (out.proposals ?? []).slice(0, 5)) {
    const shape = ProposalShape.safeParse(raw);
    const action = ActionSchema.safeParse(
      shape.success ? shape.data.action : (raw as { action?: unknown } | null)?.action,
    );
    const label = JSON.stringify((raw as { action?: unknown } | null)?.action ?? raw).slice(0, 200);
    if (!shape.success || !action.success) {
      io.rejected.push({
        agent: "coordinator",
        kind: "proposal",
        statement: label,
        reason: !action.success
          ? `action is not a permitted kind or is malformed: ${action.error.issues[0]?.message ?? "invalid"}`
          : "malformed proposal",
      });
      continue;
    }
    const { ok, bad } = checkRefs(shape.data.refs, known(io));
    if (bad.length || !ok.length) {
      io.rejected.push({
        agent: "coordinator",
        kind: "proposal",
        statement: label,
        reason: bad.length
          ? `unknown reference(s): ${bad.join(", ")}`
          : "proposal without a source reference",
      });
      continue;
    }
    proposals.push(makeProposal(view, io, action.data, shape.data.rationale, ok, "model"));
  }
  return { proposals };
}

function ruleProposals(view: RunView, io: AgentIO): Proposal[] {
  const out: Proposal[] = [];
  for (const a of view.anomalies.slice(0, 3)) {
    const assetRef = refOf("asset", a.assetId);
    const asset = sources(io).get(assetRef);
    if (!asset) continue;
    const action: Action = {
      kind: "create_work_order",
      assetId: a.assetId,
      title:
        `Inspect ${asset.title.slice(0, 80)}: ${a.metric} ${a.severity === "crit" ? "critical" : "warning"}`.slice(
          0,
          120,
        ),
      description:
        `GhostMind rule-based proposal (no model used). ${a.summary}. Confirm the reading on site and inspect the equipment.`.slice(
          0,
          1000,
        ),
      priority: a.severity === "crit" ? "high" : "normal",
    };
    out.push(
      makeProposal(
        view,
        io,
        action,
        `Detected ${a.severity} ${a.metric} anomaly.`,
        [assetRef, ...a.refs.filter((r) => r !== assetRef)].slice(0, 5),
        "rule",
      ),
    );
  }
  return out;
}

// ------------------------------------------------------------------ Guardian (deterministic)

const URL_RE = /\bhttps?:\/\/|\bwww\./i;

export async function guardian(view: RunView, io: AgentIO): Promise<AgentOutput> {
  const [policyRec] = await tool(io, "query_policies", {});
  const policyRef: Ref[] = policyRec ? [policyRec.ref] : [];
  const seen = new Set<string>();
  const checked: Proposal[] = [];
  for (const p of view.proposals) {
    if (seen.has(p.paramsHash)) continue;
    seen.add(p.paramsHash);
    const deny: string[] = [];
    const warn: string[] = [];
    const a = p.action;
    if (p.agent !== "coordinator")
      deny.push(`only the Coordinator may propose actions (proposed by ${p.agent})`);
    if (!view.policy.allowedActions.includes(a.kind))
      deny.push(`action kind ${a.kind} is not allowed by the workspace policy`);
    const target =
      a.kind === "add_incident_note"
        ? refOf("incident", a.incidentId)
        : a.assetId
          ? refOf("asset", a.assetId)
          : null;
    if (target && !sources(io).has(target))
      deny.push(`target ${target} was not retrieved in this run, so it cannot be verified`);
    if (target?.startsWith("asset:") && sources(io).get(target)?.fields["retired"] === true)
      deny.push("target asset is retired");
    if (!p.refs.length || p.refs.some((r) => !sources(io).has(r)))
      deny.push("proposal cites records that were not retrieved in this run");
    const texts = [
      a.kind === "add_incident_note" ? a.text : "",
      "title" in a ? a.title : "",
      "description" in a ? a.description : "",
      p.rationale,
    ];
    const flags = [...new Set(texts.flatMap(injectionFlags))];
    if (flags.length)
      deny.push(
        `proposal text contains instruction-like content (${flags.map((f) => f.split(":")[1]).join(", ")})`,
      );
    if (texts.some((t) => URL_RE.test(t)))
      warn.push("proposal text contains a link; check it before approving");
    const flagged = p.taint.filter((r) => sources(io).get(r)?.flags.length);
    if (flagged.length)
      warn.push(
        `written after reading records flagged as possible injection: ${flagged.slice(0, 3).join(", ")}`,
      );
    if (p.taint.length)
      warn.push(
        `derived from ${String(p.taint.length)} human- or device-authored record(s); review the cited records`,
      );
    if (p.origin === "rule") warn.push("rule-based proposal (no model)");
    const verdict: GuardianVerdict = deny.length
      ? { verdict: "deny", reasons: deny }
      : {
          verdict: "allow",
          reasons: [
            "requires approval by a human operator, admin or owner",
            ...warn.map((w) => `warning: ${w}`),
          ],
        };
    if (verdict.verdict === "deny")
      rule(
        io,
        "observation",
        `Guardian denied proposal ${p.proposalId} (${a.kind}): ${deny.join("; ")}.`,
        policyRef,
      );
    checked.push({ ...p, guardian: verdict });
  }
  if (view.refusedToolCalls.length)
    rule(
      io,
      "observation",
      `${String(view.refusedToolCalls.length)} tool request(s) in this run were refused by permission or schema checks: ${[...new Set(view.refusedToolCalls)].slice(0, 5).join("; ")}.`,
      policyRef,
    );
  return { proposals: checked };
}
