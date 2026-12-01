/**
 * GhostMind orchestration graph (LangGraph.js, ADR 0027 §5).
 *
 * Bounded by construction: a fixed, acyclic pipeline with one pass per node, tool loops capped at
 * MAX_TOOL_ROUNDS inside a node, a recursion limit just above the node count, and the run budget charged before
 * every step, model call and tool call. A node that hits the budget or fails stops the run; later agent nodes then
 * do nothing, and `report` and `finish` still record the partial result.
 *
 * The graph pauses at a breakpoint before `approval` until people have decided every allowed proposal. Decisions
 * are read from the signed ledger; nothing passed at resume time can approve anything.
 */
import {
  Annotation,
  END,
  START,
  StateGraph,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import {
  archivist,
  coordinator,
  forecaster,
  guardian,
  investigator,
  sentinel,
  strategist,
  type AgentIO,
  type AgentOutput,
  type Anomaly,
  type RunView,
} from "./agents";
import { BudgetExceeded, Meter } from "./budget";
import type { CheckpointStore } from "./checkpoint";
import { DurableSaver } from "./checkpoint";
import type { DataPort } from "./data";
import type { ChatProvider } from "./providers";
import {
  AGENT_INFO,
  ZERO_USAGE,
  type AgentName,
  type Budget,
  type Finding,
  type PlanStep,
  type Policy,
  type Proposal,
  type Ref,
  type RejectedClaim,
  type RiskEstimate,
  type RunRequest,
  type RunStatus,
  type SourceRecord,
  type StepTrace,
  type TimelineEntry,
  type ToolCallLog,
  type Usage,
} from "./schema";

export const GRAPH_VERSION = 1;

export const PIPELINE = [
  "sentinel",
  "archivist",
  "investigator",
  "forecaster",
  "strategist",
  "coordinator",
  "guardian",
] as const satisfies readonly AgentName[];
export const GRAPH_NODES = [...PIPELINE, "report", "approval", "finish"] as const;
export type GraphNode = (typeof GRAPH_NODES)[number];
/** Edges of the compiled graph (also used by the monitoring UI). */
export const GRAPH_EDGES: [string, string][] = [
  ["__start__", GRAPH_NODES[0]],
  ...GRAPH_NODES.slice(1).map((n, i): [string, string] => [GRAPH_NODES[i] as string, n]),
  [GRAPH_NODES[GRAPH_NODES.length - 1] as string, "__end__"],
];
export const RECURSION_LIMIT = GRAPH_NODES.length + 4;

const last = <T>() => Annotation<T>({ reducer: (_a: T, b: T) => b, default: () => undefined as T });
const append = <T>() => Annotation<T[]>({ reducer: (a, b) => [...a, ...b], default: () => [] });

export const RunState = Annotation.Root({
  runId: last<string>(),
  request: last<RunRequest>(),
  policy: last<Policy>(),
  budget: last<Budget>(),
  usage: Annotation<Usage>({ reducer: (_a, b) => b, default: () => ZERO_USAGE }),
  sources: Annotation<Record<string, SourceRecord>>({
    reducer: (a, b) => ({ ...a, ...b }),
    default: () => ({}),
  }),
  findings: append<Finding>(),
  rejected: append<RejectedClaim>(),
  anomalies: Annotation<Anomaly[]>({ reducer: (_a, b) => b, default: () => [] }),
  timeline: Annotation<TimelineEntry[]>({ reducer: (_a, b) => b, default: () => [] }),
  plan: Annotation<PlanStep[]>({ reducer: (_a, b) => b, default: () => [] }),
  risk: Annotation<RiskEstimate | null>({ reducer: (_a, b) => b, default: () => null }),
  proposals: Annotation<Proposal[]>({ reducer: (_a, b) => b, default: () => [] }),
  decisions: Annotation<Record<string, Decision>>({ reducer: (_a, b) => b, default: () => ({}) }),
  trace: append<StepTrace>(),
  status: Annotation<RunStatus>({ reducer: (_a, b) => b, default: () => "running" }),
  stopReason: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  degraded: Annotation<boolean>({ reducer: (a, b) => a || b, default: () => false }),
});
export type State = typeof RunState.State;
export type Update = typeof RunState.Update;

export interface Decision {
  decision: "approve" | "reject";
  by: string;
  eventId: string;
}

/** Ledger side effects of the graph. Implementations must be idempotent for report, proposals and finish. */
export interface Recorder {
  step(runId: string, trace: StepTrace): Promise<void>;
  report(state: State, status: RunStatus): Promise<void>;
  decisions(
    runId: string,
    proposals: readonly Proposal[],
  ): { decided: Record<string, Decision>; pending: string[] };
  finish(state: State): Promise<void>;
}

export interface GraphDeps {
  port: DataPort;
  providers: () => readonly ChatProvider[];
  recorder: Recorder;
  /** Monotonic clock (ms). */
  now: () => number;
}

const AGENT_FNS: Record<AgentName, (v: RunView, io: AgentIO) => Promise<AgentOutput>> = {
  sentinel,
  archivist,
  investigator,
  forecaster,
  strategist,
  coordinator,
  guardian,
};

export function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return (e instanceof Error && e.name === "AbortError") || signal?.aborted === true;
}

function viewOf(s: State): RunView {
  return {
    runId: s.runId,
    request: s.request,
    policy: s.policy,
    findings: s.findings,
    anomalies: s.anomalies,
    timeline: s.timeline,
    plan: s.plan,
    risk: s.risk,
    proposals: s.proposals,
    refusedToolCalls: s.trace.flatMap((t) =>
      t.tools.filter((x) => !x.allowed).map((x) => `${x.agent}/${x.tool}: ${x.reason}`),
    ),
  };
}

function agentNode(agent: AgentName, deps: GraphDeps) {
  return async (s: State, config?: LangGraphRunnableConfig): Promise<Update> => {
    if (s.status !== "running") return {};
    const signal = config?.signal;
    const meter = new Meter(s.budget, s.usage, deps.now);
    const sources = new Map<Ref, SourceRecord>(Object.entries(s.sources));
    const log: ToolCallLog[] = [];
    const io: AgentIO = {
      agent,
      meter,
      tools: { agent, port: deps.port, policy: s.policy, meter, log, sources, now: deps.now },
      providers: AGENT_INFO[agent].usesModel ? deps.providers() : [],
      signal,
      attempts: [],
      findings: [],
      rejected: [],
      notes: [],
      degraded: false,
      now: deps.now,
    };
    let out: AgentOutput = {};
    let status: RunStatus = "running";
    let stopReason: string | null = null;
    let stepStatus: StepTrace["status"] = "ok";
    try {
      meter.step();
      out = await AGENT_FNS[agent](viewOf(s), io);
      if (io.degraded) stepStatus = "degraded";
    } catch (e) {
      if (isAbort(e, signal)) throw e;
      stepStatus = "failed";
      if (e instanceof BudgetExceeded) {
        status = "budget-exhausted";
        stopReason = `${AGENT_INFO[agent].title}: ${e.message}`;
      } else {
        status = "failed";
        stopReason = `${AGENT_INFO[agent].title} failed: ${(e as Error).message.slice(0, 200)}`;
      }
    }
    const usage = meter.finish();
    const added: Record<string, SourceRecord> = {};
    for (const [k, v] of sources) if (!(k in s.sources)) added[k] = v;
    const before = s.usage;
    const trace: StepTrace = {
      node: agent,
      status: stepStatus,
      elapsedMs: Math.max(0, usage.elapsedMs - before.elapsedMs),
      modelCalls: usage.modelCalls - before.modelCalls,
      tokensIn: usage.tokensIn - before.tokensIn,
      tokensOut: usage.tokensOut - before.tokensOut,
      attempts: io.attempts.slice(0, 12),
      tools: log.slice(0, 24),
      findings: io.findings.length,
      rejected: io.rejected.length,
      note: (stopReason ?? io.notes.slice(-3).join("; ")).slice(0, 300),
    };
    await deps.recorder.step(s.runId, trace);
    return {
      usage,
      sources: added,
      findings: io.findings,
      rejected: io.rejected,
      trace: [trace],
      degraded: io.degraded,
      ...(out.anomalies ? { anomalies: out.anomalies } : {}),
      ...(out.timeline ? { timeline: out.timeline } : {}),
      ...(out.plan ? { plan: out.plan } : {}),
      ...(out.risk !== undefined ? { risk: out.risk } : {}),
      ...(out.proposals ? { proposals: out.proposals } : {}),
      ...(status !== "running" ? { status, stopReason } : {}),
    };
  };
}

export function reportStatus(s: State): RunStatus {
  if (s.status !== "running") return s.status;
  return s.proposals.some((p) => p.guardian.verdict === "allow")
    ? "awaiting-approval"
    : "completed";
}

export function buildGraph(deps: GraphDeps, store: CheckpointStore) {
  const saver = new DurableSaver(store);
  const g = new StateGraph(RunState)
    .addNode("sentinel", agentNode("sentinel", deps))
    .addNode("archivist", agentNode("archivist", deps))
    .addNode("investigator", agentNode("investigator", deps))
    .addNode("forecaster", agentNode("forecaster", deps))
    .addNode("strategist", agentNode("strategist", deps))
    .addNode("coordinator", agentNode("coordinator", deps))
    .addNode("guardian", agentNode("guardian", deps))
    .addNode("report", async (s: State): Promise<Update> => {
      await deps.recorder.report(s, reportStatus(s));
      return {};
    })
    .addNode("approval", (s: State): Update => {
      if (s.status !== "running") return {};
      const allowed = s.proposals.filter((p) => p.guardian.verdict === "allow");
      if (!allowed.length) return { status: "completed" };
      const d = deps.recorder.decisions(s.runId, allowed);
      // The orchestrator continues past the breakpoint only when every proposal is decided (decisions only
      // accumulate, so this cannot regress). Failing here keeps the run paused before this node.
      if (d.pending.length)
        throw new Error(`resumed with ${String(d.pending.length)} undecided proposal(s)`);
      return { decisions: d.decided, status: "completed" };
    })
    .addNode("finish", async (s: State): Promise<Update> => {
      await deps.recorder.finish(s);
      return {};
    })
    .addEdge(START, "sentinel")
    .addEdge("sentinel", "archivist")
    .addEdge("archivist", "investigator")
    .addEdge("investigator", "forecaster")
    .addEdge("forecaster", "strategist")
    .addEdge("strategist", "coordinator")
    .addEdge("coordinator", "guardian")
    .addEdge("guardian", "report")
    .addEdge("report", "approval")
    .addEdge("approval", "finish")
    .addEdge("finish", END);
  // Human approval gate: a static breakpoint before `approval`. (Dynamic `interrupt()` needs AsyncLocalStorage,
  // which browsers lack; it failed in the browser journey with "Called interrupt() outside the context of a graph".)
  return { graph: g.compile({ checkpointer: saver, interruptBefore: ["approval"] }), saver };
}
