/** Equipment incident investigation and recovery plan, end to end on real kernels (scripted model, SIMULATED telemetry). */
import { describe, expect, it } from "vitest";
import { decide, executeApproved, requestRun } from "./human";
import { foldRuns } from "./monitor";
import { GRAPH_EDGES, GRAPH_NODES } from "./graph";
import {
  FOUNDER,
  RecordingExecutor,
  ScriptedProvider,
  goodModel,
  mind,
  sync,
  workspace,
} from "./test-support";

describe("equipment incident investigation and recovery plan", () => {
  it("runs all seven agents, pauses for approval, executes only what a person approved, and records the outcome", async () => {
    const f = await workspace();
    const model = new ScriptedProvider(goodModel);
    const gm = mind(f, [model]);
    expect(gm.ready()).toEqual({ ok: true, reason: "" });

    const runId = await requestRun(f.human, {
      question: "Why is P-1 vibrating and what should we do?",
      assetId: "asset-pump-1",
      incidentId: "inc-1",
    });
    await sync(f.human, f.agent);
    await gm.process();
    await sync(f.human, f.agent);

    const run = foldRuns(f.human).get(runId);
    if (!run?.report) throw new Error("no report");
    expect(run.status).toBe("awaiting-approval");
    expect(run.steps.map((s) => s.node)).toEqual([
      "sentinel",
      "archivist",
      "investigator",
      "forecaster",
      "strategist",
      "coordinator",
      "guardian",
    ]);
    expect(run.steps.every((s) => s.status === "ok")).toBe(true);
    // Deterministic agents made no model calls; model agents one each.
    expect(Object.fromEntries(run.steps.map((s) => [s.node, s.modelCalls]))).toMatchObject({
      sentinel: 0,
      archivist: 0,
      forecaster: 0,
      guardian: 0,
      investigator: 1,
      strategist: 1,
      coordinator: 1,
    });

    const report = run.report as unknown as {
      findings: { agent: string; kind: string; refs: string[]; origin: string }[];
      sources: { ref: string; simulated: boolean }[];
      timeline: unknown[];
      plan: unknown[];
      risk: { score: number; level: string; horizonMs: number | null } | null;
      rejected: unknown[];
    };
    const kinds = new Set(report.findings.map((x) => x.kind));
    expect([...kinds].sort()).toEqual([
      "hypothesis",
      "observation",
      "recommendation",
      "uncertainty",
    ]);
    // Every non-uncertainty finding cites at least one record, and every cited record is in the report's sources.
    const srcs = new Set(report.sources.map((s) => s.ref));
    for (const x of report.findings) {
      if (x.kind !== "uncertainty") expect(x.refs.length).toBeGreaterThan(0);
      for (const r of x.refs) expect(srcs.has(r)).toBe(true);
    }
    expect(report.findings.some((x) => x.agent === "sentinel" && x.origin === "rule")).toBe(true);
    expect(report.sources.find((s) => s.ref.startsWith("telemetry:"))?.simulated).toBe(true);
    expect(report.timeline).toHaveLength(2);
    expect(report.plan).toHaveLength(2);
    expect(report.risk?.level).toMatch(/moderate|high|critical/);
    expect(report.risk?.horizonMs).toBeGreaterThan(0);
    expect(report.rejected).toEqual([]);

    expect(run.proposals).toHaveLength(2);
    const [wo, note] = run.proposals;
    if (!wo || !note) throw new Error("proposals missing");
    expect(wo.action.kind).toBe("create_work_order");
    expect(wo.guardian.verdict).toBe("allow");
    expect(wo.hashOk).toBe(true);
    expect(wo.taint.length).toBeGreaterThan(0); // derived from human-authored records

    // Nothing has been executed yet, and processing again does nothing while decisions are pending.
    await gm.process();
    expect(foldRuns(f.agent).get(runId)?.finished).toBeNull();

    const exec = new RecordingExecutor();
    await decide(f.human, FOUNDER.actor, {
      proposalId: wo.proposalId,
      decision: "approve",
      note: "go",
    });
    await decide(f.human, FOUNDER.actor, {
      proposalId: note.proposalId,
      decision: "reject",
      note: "not needed",
    });
    expect((await executeApproved(f.human, wo.proposalId, exec)).outcome).toBe("done");
    expect((await executeApproved(f.human, note.proposalId, exec)).outcome).toBe("skipped");
    expect((await executeApproved(f.human, wo.proposalId, exec)).outcome).toBe("skipped"); // idempotent
    expect(exec.done.map((d) => d.action.kind)).toEqual(["create_work_order"]);

    await sync(f.human, f.agent);
    await gm.process();
    await sync(f.human, f.agent);
    const done = foldRuns(f.human).get(runId);
    expect(done?.finished).toMatchObject({ status: "completed", approved: 1, rejected: 1 });
    // The repeated execution returned "skipped" without writing another event; the rejected note recorded a skip.
    expect(
      done?.proposals.find((p) => p.proposalId === wo.proposalId)?.executions.map((x) => x.outcome),
    ).toEqual(["done"]);
    expect(
      done?.proposals
        .find((p) => p.proposalId === note.proposalId)
        ?.executions.map((x) => x.outcome),
    ).toEqual(["skipped"]);
    expect(model.calls.map((c) => c.agent)).toEqual(["investigator", "strategist", "coordinator"]);
  });

  it("is a bounded, acyclic pipeline", () => {
    const next = new Map(GRAPH_EDGES);
    const seen = new Set<string>();
    let n = "__start__";
    while (n !== "__end__") {
      expect(seen.has(n)).toBe(false);
      seen.add(n);
      n = next.get(n) ?? "__end__";
    }
    expect(seen.size).toBe(GRAPH_NODES.length + 1);
    expect(GRAPH_EDGES).toHaveLength(GRAPH_NODES.length + 1);
  });
});
