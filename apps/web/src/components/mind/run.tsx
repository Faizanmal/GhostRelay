"use client";

import "@xyflow/react/dist/style.css";
import { Background, ReactFlow, type Edge, type Node } from "@xyflow/react";
import { useMemo, useState } from "react";
import {
  AGENT_INFO,
  GRAPH_EDGES,
  GRAPH_NODES,
  currentPolicy,
  decide,
  effectiveDecision,
  executeApproved,
  type AgentName,
  type ProposalRecord,
  type RunRecord,
  type StepRecord,
} from "@ghostrelay/mind";
import { Badge, Button, Card, ErrorText, Notice } from "@/components/ui";
import type { MindApp } from "@/lib/mind/runtime";

interface Finding {
  id: string;
  agent: AgentName;
  kind: string;
  statement: string;
  refs: string[];
  confidence: string | null;
  origin: string;
}
interface Source {
  ref: string;
  title: string;
  simulated: boolean;
  untrusted: boolean;
  verification: string | null;
  flags: string[];
}
interface Report {
  status: string;
  reason: string;
  degraded: boolean;
  findings: Finding[];
  rejected: { agent: string; kind: string; statement: string; reason: string }[];
  sources: Source[];
  timeline: { at: number | null; text: string; refs: string[] }[];
  plan: { step: number; text: string; refs: string[] }[];
  risk: {
    score: number;
    level: string;
    horizonMs: number | null;
    method: string;
    refs: string[];
  } | null;
  usage: {
    steps: number;
    modelCalls: number;
    tokensIn: number;
    tokensOut: number;
    tokensEstimated: boolean;
    toolCalls: number;
    elapsedMs: number;
  };
  truncated: boolean;
}

const KIND_TITLE: Record<string, string> = {
  observation: "Observations (shown by the cited records)",
  hypothesis: "Hypotheses (inferred, not established)",
  recommendation: "Recommendations",
  uncertainty: "Uncertainties and gaps",
};

const STEP_COLOR: Record<string, string> = {
  ok: "#22c55e",
  degraded: "#f59e0b",
  failed: "#ef4444",
  skipped: "#64748b",
};

function nodeLabel(n: string): string {
  return n in AGENT_INFO ? AGENT_INFO[n as AgentName].title : n[0]?.toUpperCase() + n.slice(1);
}

function ExecutionGraph({ run }: { run: RunRecord }) {
  const lastStep = (n: string): StepRecord | undefined =>
    run.steps.filter((s) => s.node === n).at(-1);
  const reached = new Set(run.steps.map((s) => s.node));
  if (run.report) reached.add("report");
  if (run.finished) {
    reached.add("approval");
    reached.add("finish");
  }
  const nodes: Node[] = GRAPH_NODES.map((n, i) => {
    const s = lastStep(n);
    const status =
      s?.status ??
      (reached.has(n)
        ? "ok"
        : run.status === "awaiting-approval" && n === "approval"
          ? "waiting"
          : "not run");
    const color = STEP_COLOR[status] ?? (status === "waiting" ? "#38bdf8" : "#334155");
    return {
      id: n,
      position: { x: (i % 5) * 190, y: Math.floor(i / 5) * 110 },
      data: {
        label: (
          <div
            className="text-left text-[11px] leading-tight"
            data-testid={`graph-node-${n}`}
            data-status={status}
          >
            <div className="font-semibold">{nodeLabel(n)}</div>
            <div>{status}</div>
            {s && (
              <div className="text-[10px] opacity-80">
                {s.elapsedMs} ms · {s.modelCalls} model · {s.tokensIn + s.tokensOut} tok ·{" "}
                {s.tools.length} tools
              </div>
            )}
          </div>
        ),
      },
      style: {
        border: `2px solid ${color}`,
        background: "#0b1220",
        color: "#e2e8f0",
        width: 170,
        borderRadius: 8,
      },
      draggable: false,
    };
  });
  const edges: Edge[] = GRAPH_EDGES.filter(
    ([a, b]) => !a.startsWith("__") && !b.startsWith("__"),
  ).map(([a, b]) => ({
    id: `${a}-${b}`,
    source: a,
    target: b,
    animated: run.status === "running" && reached.has(a) && !reached.has(b),
  }));
  return (
    <div className="h-[260px] rounded border border-border" data-testid="mind-graph">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
      </ReactFlow>
    </div>
  );
}

function RefChip({
  r,
  src,
  onPick,
}: {
  r: string;
  src: Source | undefined;
  onPick: (r: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(r)}
      className={`rounded border px-1 font-mono text-[11px] hover:bg-border/40 ${src?.flags.length ? "border-warn text-warn" : "border-border text-muted"}`}
      data-testid="ref-chip"
      title={src?.title ?? "record not in the report"}
    >
      {r.length > 48 ? `${r.slice(0, 46)}…` : r}
    </button>
  );
}

function SourcePanel({ src }: { src: Source | undefined }) {
  if (!src) return <Notice>Select a reference to see the record it points to.</Notice>;
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="source-panel">
      <span className="font-mono text-xs">{src.ref}</span>
      <span>{src.title}</span>
      <div className="flex flex-wrap gap-1">
        {src.simulated && <Badge tone="pending">SIMULATED</Badge>}
        <Badge tone={src.untrusted ? "pending" : "trusted"}>
          {src.untrusted ? "authored by people or devices" : "system data"}
        </Badge>
        {src.verification && (
          <Badge tone={src.verification === "verified" ? "accepted" : "denied"}>
            {src.verification}
          </Badge>
        )}
        {src.flags.map((f) => (
          <Badge key={f} tone="denied">
            {f}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function Proposal({ app, p, run }: { app: MindApp; p: ProposalRecord; run: RunRecord }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const k = app.field.kernel;
  const { policy } = currentPolicy(k);
  const d = effectiveDecision(p, run.requested?.by ?? null, policy);
  const myRoles = k.memberRoles(app.field.signer.deviceId, app.field.meta.actor);
  const canDecide = ["owner", "admin", "operator"].some((r) => myRoles.has(r as "owner"));
  const exec = p.executions.find((x) => x.outcome === "done") ?? p.executions.at(-1);
  const act = async (decision: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      await decide(k, app.field.meta.actor, { proposalId: p.proposalId, decision, note: "" });
      if (decision === "approve") await executeApproved(k, p.proposalId, app.executor());
      app.sync();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const a = p.action;
  return (
    <li
      className="flex flex-col gap-2 rounded border border-border p-3"
      data-testid="mind-proposal"
      data-verdict={p.guardian.verdict}
      data-decision={d.state}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge>{a.kind}</Badge>
        <span className="font-medium">
          {a.kind === "add_incident_note" ? `Note on ${a.incidentId}` : `${a.title}`}
        </span>
        {"priority" in a && <Badge>{a.priority}</Badge>}
        <Badge tone={p.origin === "rule" ? "pending" : undefined}>
          {p.origin === "rule" ? "rule-based" : "model"}
        </Badge>
        <Badge tone={p.guardian.verdict === "allow" ? "accepted" : "denied"}>
          Guardian: {p.guardian.verdict}
        </Badge>
        <Badge
          tone={d.state === "approved" ? "accepted" : d.state === "rejected" ? "denied" : "pending"}
        >
          {d.state}
        </Badge>
      </div>
      <p className="whitespace-pre-wrap text-sm text-muted">
        {a.kind === "add_incident_note"
          ? a.text
          : a.kind === "create_work_order"
            ? a.description
            : ""}
      </p>
      <p className="text-xs">Rationale: {p.rationale}</p>
      <ul className="list-disc pl-5 text-xs text-muted">
        {p.guardian.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {p.taint.length > 0 && (
        <p className="text-xs text-warn">Derived from untrusted records: {p.taint.join(", ")}</p>
      )}
      {d.ignored.length > 0 && (
        <p className="text-xs text-bad">Ignored decisions: {d.ignored.join("; ")}</p>
      )}
      {exec && (
        <p className="text-xs" data-testid="mind-execution" data-outcome={exec.outcome}>
          Execution: {exec.outcome} {exec.resultRef ? `→ ${exec.resultRef}` : ""} ({exec.detail}) by{" "}
          {exec.by}
        </p>
      )}
      {p.guardian.verdict === "allow" &&
        d.state === "pending" &&
        (canDecide ? (
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void act("approve")} data-testid="mind-approve">
              Approve and execute
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void act("reject")}
              data-testid="mind-reject"
            >
              Reject
            </Button>
          </div>
        ) : (
          <Notice>Only operators, admins and owners can decide. Agents never can.</Notice>
        ))}
      <ErrorText message={error} />
    </li>
  );
}

export function RunDetail({ app, run }: { app: MindApp; run: RunRecord }) {
  const report = run.report as unknown as Report | null;
  const [picked, setPicked] = useState<string | null>(null);
  const sources = useMemo(() => new Map((report?.sources ?? []).map((s) => [s.ref, s])), [report]);
  const start = run.starts[0];
  return (
    <div className="flex flex-col gap-4" data-testid="mind-run" data-status={run.status}>
      <Card title="Execution graph">
        <ExecutionGraph run={run} />
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted">
          <span>
            Status: <strong data-testid="mind-run-status">{run.status}</strong>
          </span>
          {report && (
            <span data-testid="mind-usage">
              {report.usage.modelCalls} model calls · {report.usage.tokensIn} in /{" "}
              {report.usage.tokensOut} out tokens
              {report.usage.tokensEstimated ? " (some estimated)" : ""} · {report.usage.toolCalls}{" "}
              tool calls · {report.usage.elapsedMs} ms
            </span>
          )}
          {start && (
            <span>
              Providers:{" "}
              {start.providers.map((p) => `${p.id} (${p.kind}, ${p.model})`).join(", ") || "none"}
            </span>
          )}
          {start && (
            <span className="font-mono">
              prompt {start.promptHash.slice(0, 10)} · tools {start.toolRegistryHash.slice(0, 10)}
            </span>
          )}
          {run.starts.length > 1 && (
            <Badge tone="pending">resumed after interruption ×{run.starts.length - 1}</Badge>
          )}
        </div>
        {report?.degraded && (
          <Notice>
            DEGRADED: some agents had no usable model. Their output is rule-based or missing, and
            labeled.
          </Notice>
        )}
        {report?.reason && <p className="text-sm text-warn">{report.reason}</p>}
      </Card>

      <Card title="Steps, providers and tool calls">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted">
              <tr>
                <th className="p-1">Agent</th>
                <th className="p-1">Status</th>
                <th className="p-1">Latency</th>
                <th className="p-1">Tokens</th>
                <th className="p-1">Provider attempts</th>
                <th className="p-1">Tool calls</th>
              </tr>
            </thead>
            <tbody>
              {run.steps.map((s) => (
                <tr
                  key={s.eventId}
                  className="border-t border-border align-top"
                  data-testid="mind-step"
                  data-node={s.node}
                  data-status={s.status}
                >
                  <td className="p-1">
                    {nodeLabel(s.node)}
                    {s.attempt > 1 ? ` (attempt ${String(s.attempt)})` : ""}
                  </td>
                  <td className="p-1">{s.status}</td>
                  <td className="p-1">{s.elapsedMs} ms</td>
                  <td className="p-1">
                    {s.tokensIn}/{s.tokensOut}
                  </td>
                  <td className="p-1">
                    {s.attempts.map((a, i) => (
                      <div key={i}>
                        {a.provider}: {a.outcome} {a.ms ? `${String(a.ms)} ms` : ""} {a.detail}
                      </div>
                    ))}
                  </td>
                  <td className="p-1">
                    {s.tools.map((t, i) => (
                      <div
                        key={i}
                        className={t.allowed ? "" : "text-bad"}
                        data-testid="mind-tool"
                        data-allowed={String(t.allowed)}
                      >
                        {t.tool}{" "}
                        {t.allowed ? `→ ${String(t.refs)} records` : `refused: ${t.reason}`}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {report && (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="flex flex-col gap-4">
            {(["observation", "hypothesis", "recommendation", "uncertainty"] as const).map(
              (kind) => {
                const list = report.findings.filter((f) => f.kind === kind);
                return (
                  <Card key={kind} title={`${KIND_TITLE[kind] ?? kind} (${String(list.length)})`}>
                    <ul className="flex flex-col gap-2" data-testid={`findings-${kind}`}>
                      {list.map((f) => (
                        <li key={f.id} className="text-sm" data-testid="mind-finding">
                          <span className="mr-1 text-xs text-muted">
                            {AGENT_INFO[f.agent].title}
                            {f.origin === "rule" ? " · rule" : " · model"}
                            {f.confidence ? ` · ${f.confidence} confidence` : ""}:
                          </span>
                          {f.statement}
                          <span className="ml-1 inline-flex flex-wrap gap-1">
                            {f.refs.map((r) => (
                              <RefChip key={r} r={r} src={sources.get(r)} onPick={setPicked} />
                            ))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                );
              },
            )}
            <Card title={`Rejected model output (${String(report.rejected.length)})`}>
              <p className="mb-2 text-xs text-muted">
                Claims that cited records the run never retrieved, or broke the output rules, are
                kept here and not used.
              </p>
              <ul className="flex flex-col gap-1 text-xs" data-testid="mind-rejected">
                {report.rejected.map((r, i) => (
                  <li key={i}>
                    <Badge tone="denied">{r.kind}</Badge> {r.statement}{" "}
                    <span className="text-bad">({r.reason})</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <div className="flex flex-col gap-4">
            <Card title="Selected record">
              <SourcePanel src={picked ? sources.get(picked) : undefined} />
            </Card>
            <Card title="Risk (Forecaster)">
              {report.risk ? (
                <div className="flex flex-col gap-1 text-sm" data-testid="mind-risk">
                  <span className="text-2xl font-semibold">
                    {report.risk.score}/100 · {report.risk.level}
                  </span>
                  {report.risk.horizonMs !== null && (
                    <span>
                      Projected critical in ~{Math.round(report.risk.horizonMs / 60_000)} min at the
                      current trend
                    </span>
                  )}
                  <span className="text-xs text-muted">{report.risk.method}</span>
                </div>
              ) : (
                <Notice>No risk estimate.</Notice>
              )}
            </Card>
            <Card title="Timeline (Investigator)">
              <ol className="flex flex-col gap-1 text-sm">
                {report.timeline.map((t, i) => (
                  <li key={i}>
                    {t.at ? new Date(t.at).toLocaleString() : "time unknown"}: {t.text}{" "}
                    {t.refs.map((r) => (
                      <RefChip key={r} r={r} src={sources.get(r)} onPick={setPicked} />
                    ))}
                  </li>
                ))}
              </ol>
            </Card>
            <Card title="Recovery plan (Strategist)">
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm" data-testid="mind-plan">
                {report.plan.map((s) => (
                  <li key={s.step}>
                    {s.text}{" "}
                    {s.refs.map((r) => (
                      <RefChip key={r} r={r} src={sources.get(r)} onPick={setPicked} />
                    ))}
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      )}

      <Card title={`Proposed actions (${String(run.proposals.length)})`}>
        <p className="mb-2 text-xs text-muted">
          Proposals are recorded by the GhostMind device. Only a person can approve; approval runs
          the action on this device with your key.
        </p>
        <ul className="flex flex-col gap-2">
          {run.proposals.map((p) => (
            <Proposal key={p.proposalId} app={app} p={p} run={run} />
          ))}
        </ul>
        {run.finished && (
          <p className="mt-2 text-sm" data-testid="mind-outcome">
            Outcome: {run.finished.status}, {run.finished.approved} approved,{" "}
            {run.finished.rejected} rejected. {run.finished.reason}
          </p>
        )}
      </Card>
    </div>
  );
}
