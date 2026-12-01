/**
 * GhostMind orchestrator, running on an agent device (its own key, role `agent` only).
 *
 *  - Starts only runs a person requested (`mind.run.requested`, VALID, by a human role).
 *  - Records every step, the report, proposals and the outcome as signed `mind.*` events; report, proposals and
 *    finish are idempotent, so resuming after a crash never duplicates them.
 *  - Resumes interrupted runs from their last checkpoint (crash, tab close, abort) and continues paused runs once
 *    every allowed proposal has a human decision.
 *  - Never executes actions. People execute approved proposals on their own devices (`human.ts`).
 */
import type { CanonicalValue, Kernel } from "@ghostrelay/kernel/core";
import { canonicalJson, utf8 } from "@ghostrelay/kernel/core";
import type { CheckpointStore } from "./checkpoint";
import type { DataPort } from "./data";
import {
  GRAPH_VERSION,
  RECURSION_LIMIT,
  buildGraph,
  isAbort,
  type Decision,
  type Recorder,
  type State,
} from "./graph";
import { currentPolicy, effectiveDecision, foldRuns, type RunRecord } from "./monitor";
import { promptHash } from "./prompts";
import type { ChatProvider } from "./providers";
import { capBudget, type Proposal, type RunStatus, type StepTrace } from "./schema";
import { toolRegistryHash } from "./tools";

export const MAX_EVENT_BYTES = 60_000;

export interface MindOptions {
  /** Kernel opened with the agent device's signer and actor. */
  kernel: Kernel;
  deviceId: string;
  actor: string;
  port: DataPort;
  providers: () => readonly ChatProvider[];
  checkpoints: CheckpointStore;
  /** Monotonic clock (ms). Default: performance.now. */
  now?: () => number;
  onError?: (runId: string, error: unknown) => void;
}

const runAgg = (runId: string) => ({ type: "mind_run", id: runId });
const size = (v: unknown) => utf8(canonicalJson(v as CanonicalValue)).length;

export class GhostMind {
  readonly graph: ReturnType<typeof buildGraph>["graph"];
  private readonly saver: ReturnType<typeof buildGraph>["saver"];
  private readonly active = new Map<string, { promise: Promise<void>; abort: AbortController }>();
  private readonly now: () => number;

  constructor(private readonly o: MindOptions) {
    this.now = o.now ?? (() => performance.now());
    const built = buildGraph(
      { port: o.port, providers: o.providers, recorder: this.recorder(), now: this.now },
      o.checkpoints,
    );
    this.graph = built.graph;
    this.saver = built.saver;
  }

  /** The agent device must hold exactly the `agent` role; otherwise it does nothing. */
  ready(): { ok: boolean; reason: string } {
    const roles = [...this.o.kernel.memberRoles(this.o.deviceId, this.o.actor)];
    if (roles.length === 1 && roles[0] === "agent") return { ok: true, reason: "" };
    return {
      ok: false,
      reason: roles.length
        ? `agent device has roles [${roles.join(", ")}]; it must hold only "agent"`
        : "agent device is not admitted to this workspace",
    };
  }

  runs(): Map<string, RunRecord> {
    return foldRuns(this.o.kernel);
  }

  isActive(runId: string): boolean {
    return this.active.has(runId);
  }

  /** Simulate an interruption (or cancel processing): abort the in-flight invocation. */
  interrupt(runId: string): void {
    this.active.get(runId)?.abort.abort(new DOMException("interrupted", "AbortError"));
  }

  /** Start or continue every run that needs work. Safe to call repeatedly. */
  async process(): Promise<void> {
    if (!this.ready().ok) return;
    const work: Promise<void>[] = [];
    for (const r of this.runs().values()) {
      if (!r.requested || r.finished || this.active.has(r.runId)) continue;
      if (r.report?.status === "awaiting-approval" && !this.allDecided(r)) continue;
      work.push(this.drive(r.runId));
    }
    await Promise.all(work);
  }

  /** Run (or continue) one run until it finishes, pauses for approval, or is interrupted. */
  drive(runId: string): Promise<void> {
    const existing = this.active.get(runId);
    if (existing) return existing.promise;
    const abort = new AbortController();
    const promise = this.advance(runId, abort.signal)
      .catch((e: unknown) => {
        if (!isAbort(e, abort.signal)) this.o.onError?.(runId, e);
      })
      .finally(() => this.active.delete(runId));
    this.active.set(runId, { promise, abort });
    return promise;
  }

  private allDecided(r: RunRecord): boolean {
    const { policy } = currentPolicy(this.o.kernel);
    return r.proposals
      .filter((p) => p.guardian.verdict === "allow")
      .every((p) => effectiveDecision(p, r.requested?.by ?? null, policy).state !== "pending");
  }

  private async advance(runId: string, signal: AbortSignal): Promise<void> {
    const ready = this.ready();
    if (!ready.ok) throw new Error(ready.reason);
    const rec = this.runs().get(runId);
    if (!rec?.requested) throw new Error(`run ${runId} was not requested by a person`);
    if (rec.finished) return;
    const config = { configurable: { thread_id: runId }, recursionLimit: RECURSION_LIMIT, signal };
    if (await this.saver.hydrate(runId)) {
      const snap = await this.graph.getState(config);
      if (!snap.next.length) return;
      if (!snap.next.includes("approval")) {
        // Interrupted mid-run (crash, tab close, abort): continue from the last checkpoint.
        await this.recordStart(rec, true);
        await this.graph.invoke(null, config);
      }
    } else {
      const { policy } = currentPolicy(this.o.kernel);
      const budget = capBudget(rec.requested.request.budget, policy.maxBudget);
      await this.recordStart(rec, rec.starts.length > 0);
      await this.graph.invoke({ runId, request: rec.requested.request, policy, budget }, config);
    }
    // Paused at the approval breakpoint: continue only when every allowed proposal has a human decision.
    const paused = await this.graph.getState(config);
    const now = this.runs().get(runId);
    if (paused.next.includes("approval") && now && this.allDecided(now))
      await this.graph.invoke(null, config);
  }

  private async recordStart(rec: RunRecord, resumed: boolean): Promise<void> {
    const { policy, eventId } = currentPolicy(this.o.kernel);
    const budget = capBudget(rec.requested?.request.budget ?? policy.maxBudget, policy.maxBudget);
    await this.o.kernel.append({
      type: "mind.run.started",
      aggregate: runAgg(rec.runId),
      payload: {
        graphVersion: GRAPH_VERSION,
        promptHash: promptHash(),
        toolRegistryHash: toolRegistryHash(),
        providers: this.o
          .providers()
          .slice(0, 8)
          .map((p) => ({ ...p.info })),
        budget,
        policyEvent: eventId,
        resumed,
      },
    });
  }

  private recorder(): Recorder {
    const k = this.o.kernel;
    const runs = () => foldRuns(k);
    return {
      step: async (runId: string, t: StepTrace) => {
        const attempt =
          (runs()
            .get(runId)
            ?.steps.filter((s) => s.node === t.node).length ?? 0) + 1;
        await k.append({
          type: "mind.step.recorded",
          aggregate: runAgg(runId),
          payload: {
            node: t.node,
            attempt: Math.min(attempt, 100),
            status: t.status,
            elapsedMs: t.elapsedMs,
            modelCalls: t.modelCalls,
            tokensIn: t.tokensIn,
            tokensOut: t.tokensOut,
            attempts: t.attempts.map((a) => ({ ...a, detail: a.detail.slice(0, 200) })),
            tools: t.tools.map((x) => ({
              ...x,
              tool: x.tool.slice(0, 40),
              reason: x.reason.slice(0, 200),
            })),
            findings: t.findings,
            rejected: t.rejected,
            note: t.note.slice(0, 300),
          },
        });
      },
      report: async (s: State, status: RunStatus) => {
        const rec = runs().get(s.runId);
        if (!rec?.report)
          await k.append({
            type: "mind.run.reported",
            aggregate: runAgg(s.runId),
            payload: reportPayload(s, status),
          });
        const existing = new Set(rec?.proposals.map((p) => p.proposalId));
        for (const p of s.proposals) {
          if (
            existing.has(p.proposalId) ||
            p.guardian.reasons[0] === "not yet validated by Guardian"
          )
            continue;
          await k.append({
            type: "mind.proposal.created",
            aggregate: { type: "mind_proposal", id: p.proposalId },
            payload: proposalPayload(s.runId, p),
          });
        }
      },
      decisions: (runId: string, proposals: readonly Proposal[]) => {
        const rec = runs().get(runId);
        const { policy } = currentPolicy(k);
        const decided: Record<string, Decision> = {};
        const pending: string[] = [];
        for (const p of proposals) {
          const r = rec?.proposals.find((x) => x.proposalId === p.proposalId);
          const d = r ? effectiveDecision(r, rec?.requested?.by ?? null, policy) : null;
          if (!r || !d || d.state === "pending" || !d.by || !d.eventId) pending.push(p.proposalId);
          else
            decided[p.proposalId] = {
              decision: d.state === "approved" ? "approve" : "reject",
              by: d.by,
              eventId: d.eventId,
            };
        }
        return { decided, pending };
      },
      finish: async (s: State) => {
        if (runs().get(s.runId)?.finished) return;
        const values = Object.values(s.decisions);
        await k.append({
          type: "mind.run.finished",
          aggregate: runAgg(s.runId),
          payload: {
            status: s.status === "running" ? "completed" : s.status,
            approved: values.filter((d) => d.decision === "approve").length,
            rejected: values.filter((d) => d.decision === "reject").length,
            reason: (
              s.stopReason ??
              (s.degraded ? "completed with degraded agents (no usable model for some steps)" : "")
            ).slice(0, 300),
          },
        });
      },
    };
  }
}

function proposalPayload(runId: string, p: Proposal): Record<string, CanonicalValue> {
  return {
    runId,
    agent: p.agent,
    origin: p.origin,
    action: p.action,
    paramsHash: p.paramsHash,
    rationale: p.rationale.slice(0, 400),
    refs: p.refs.slice(0, 10),
    taint: p.taint.slice(0, 20),
    guardian: {
      verdict: p.guardian.verdict,
      reasons: p.guardian.reasons.slice(0, 10).map((r) => r.slice(0, 300)),
    },
  };
}

/** Report payload, shrunk to fit one ledger event (truncation is recorded). */
export function reportPayload(s: State, status: RunStatus): Record<string, CanonicalValue> {
  const cited = new Set<string>([
    ...s.findings.flatMap((f) => f.refs),
    ...s.timeline.flatMap((t) => t.refs),
    ...s.plan.flatMap((p) => p.refs),
    ...s.proposals.flatMap((p) => p.refs),
    ...(s.risk?.refs ?? []),
  ]);
  const allSources = Object.values(s.sources).sort(
    (a, b) => Number(cited.has(b.ref)) - Number(cited.has(a.ref)),
  );
  let findings = s.findings.slice(0, 40);
  let rejected = s.rejected.slice(0, 40);
  let sources = allSources.slice(0, 80);
  const build = () => ({
    status,
    reason: (s.stopReason ?? "").slice(0, 300),
    degraded: s.degraded,
    findings: findings.map((f) => ({
      ...f,
      statement: f.statement.slice(0, 600),
      refs: f.refs.slice(0, 10),
    })),
    rejected: rejected.map((r) => ({
      agent: r.agent,
      kind: r.kind.slice(0, 20),
      statement: r.statement.slice(0, 200),
      reason: r.reason.slice(0, 200),
    })),
    sources: sources.map((r) => ({
      ref: r.ref,
      title: r.title.slice(0, 120),
      simulated: r.simulated,
      untrusted: r.untrusted,
      verification: r.verification ?? null,
      flags: r.flags.slice(0, 8).map((f) => f.slice(0, 60)),
    })),
    timeline: s.timeline.slice(0, 30).map((t) => ({ ...t, refs: t.refs.slice(0, 10) })),
    plan: s.plan.slice(0, 15).map((p) => ({ ...p, refs: p.refs.slice(0, 10) })),
    risk: s.risk
      ? { ...s.risk, method: s.risk.method.slice(0, 300), refs: s.risk.refs.slice(0, 10) }
      : null,
    usage: { ...s.usage },
    truncated:
      findings.length < s.findings.length ||
      rejected.length < s.rejected.length ||
      sources.length < allSources.length,
  });
  let payload = build();
  while (size(payload) > MAX_EVENT_BYTES) {
    if (rejected.length) rejected = rejected.slice(0, Math.floor(rejected.length / 2));
    else if (sources.length > cited.size && sources.length > 10)
      sources = sources.slice(0, Math.max(10, Math.floor(sources.length * 0.75)));
    else if (findings.length > 5) findings = findings.slice(0, findings.length - 5);
    else if (sources.length > 5) sources = sources.slice(0, sources.length - 5);
    else break;
    payload = build();
  }
  return payload;
}
