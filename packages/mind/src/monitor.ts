/**
 * Read model of GhostMind runs, folded from the signed ledger on read (rebuildable, no projector tables).
 * Only VALID events count: SUSPECT events (concurrent with a device removal) and anything the kernel rejected are
 * excluded, so this view never shows an approval the authority model does not accept.
 */
import { asText, type Kernel, type SignedEvent } from "@ghostrelay/kernel/core";
import { hashValue } from "./untrusted";
import {
  DEFAULT_POLICY,
  PolicySchema,
  type Action,
  type GuardianVerdict,
  type Policy,
  type RunRequest,
  type RunStatus,
} from "./schema";

export interface StepRecord {
  eventId: string;
  wall: number;
  node: string;
  attempt: number;
  status: string;
  elapsedMs: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  attempts: { provider: string; kind: string; outcome: string; ms: number; detail: string }[];
  tools: {
    agent: string;
    tool: string;
    argsHash: string;
    allowed: boolean;
    reason: string;
    refs: number;
    ms: number;
  }[];
  findings: number;
  rejected: number;
  note: string;
}

export interface DecisionRecord {
  eventId: string;
  decision: "approve" | "reject";
  by: string;
  paramsHash: string;
  note: string;
  wall: number;
}

export interface ExecutionRecord {
  eventId: string;
  outcome: "done" | "failed" | "skipped";
  by: string;
  resultRef: string | null;
  detail: string;
  wall: number;
}

export interface ProposalRecord {
  proposalId: string;
  eventId: string;
  runId: string;
  agent: string;
  origin: "rule" | "model";
  action: Action;
  paramsHash: string;
  /** True when the recorded hash equals the hash recomputed from the recorded action. */
  hashOk: boolean;
  rationale: string;
  refs: string[];
  taint: string[];
  guardian: GuardianVerdict;
  decisions: DecisionRecord[];
  executions: ExecutionRecord[];
}

export interface RunRecord {
  runId: string;
  requested: { eventId: string; by: string; wall: number; request: RunRequest } | null;
  starts: {
    eventId: string;
    wall: number;
    resumed: boolean;
    providers: { id: string; kind: string; model: string; host: string }[];
    budget: Record<string, number>;
    promptHash: string;
    toolRegistryHash: string;
    graphVersion: number;
  }[];
  steps: StepRecord[];
  report: (Record<string, unknown> & { status: RunStatus; eventId: string; wall: number }) | null;
  proposals: ProposalRecord[];
  finished: {
    eventId: string;
    wall: number;
    status: RunStatus;
    approved: number;
    rejected: number;
    reason: string;
  } | null;
  status: "queued" | RunStatus;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- payloads were validated against the registered Zod schema at ingest; the caller names the field type
const p = <T>(e: SignedEvent, k: string) => e.payload[k] as unknown as T;

export function foldRuns(kernel: Kernel): Map<string, RunRecord> {
  const runs = new Map<string, RunRecord>();
  const proposals = new Map<string, ProposalRecord>();
  const run = (id: string): RunRecord => {
    let r = runs.get(id);
    if (!r) {
      r = {
        runId: id,
        requested: null,
        starts: [],
        steps: [],
        report: null,
        proposals: [],
        finished: null,
        status: "queued",
      };
      runs.set(id, r);
    }
    return r;
  };
  for (const e of kernel.linearized()) {
    if (!e.header.type.startsWith("mind.") || kernel.eventStatus(e.id) !== "VALID") continue;
    const id = e.header.agg.id;
    const wall = e.header.wall;
    switch (e.header.type) {
      case "mind.run.requested":
        if (!run(id).requested)
          run(id).requested = {
            eventId: e.id,
            by: e.header.actor,
            wall,
            request: e.payload as unknown as RunRequest,
          };
        break;
      case "mind.run.started":
        run(id).starts.push({
          eventId: e.id,
          wall,
          resumed: p<boolean>(e, "resumed"),
          providers: p(e, "providers"),
          budget: p(e, "budget"),
          promptHash: p(e, "promptHash"),
          toolRegistryHash: p(e, "toolRegistryHash"),
          graphVersion: p(e, "graphVersion"),
        });
        break;
      case "mind.step.recorded":
        run(id).steps.push({
          eventId: e.id,
          wall,
          ...(e.payload as unknown as Omit<StepRecord, "eventId" | "wall">),
        });
        break;
      case "mind.run.reported":
        if (!run(id).report)
          run(id).report = {
            ...(e.payload as unknown as { status: RunStatus }),
            eventId: e.id,
            wall,
          };
        break;
      case "mind.run.finished":
        if (!run(id).finished)
          run(id).finished = {
            eventId: e.id,
            wall,
            status: p(e, "status"),
            approved: p(e, "approved"),
            rejected: p(e, "rejected"),
            reason: p(e, "reason"),
          };
        break;
      case "mind.proposal.created": {
        if (proposals.has(id)) break;
        const action = p<Action>(e, "action");
        const rec: ProposalRecord = {
          proposalId: id,
          eventId: e.id,
          runId: p(e, "runId"),
          agent: p(e, "agent"),
          origin: p(e, "origin"),
          action,
          paramsHash: p(e, "paramsHash"),
          hashOk: hashValue(action) === p<string>(e, "paramsHash"),
          rationale: p(e, "rationale"),
          refs: p(e, "refs"),
          taint: p(e, "taint"),
          guardian: p(e, "guardian"),
          decisions: [],
          executions: [],
        };
        proposals.set(id, rec);
        run(rec.runId).proposals.push(rec);
        break;
      }
      case "mind.proposal.decided":
        proposals.get(id)?.decisions.push({
          eventId: e.id,
          decision: p(e, "decision"),
          by: e.header.actor,
          paramsHash: p(e, "paramsHash"),
          note: p(e, "note"),
          wall,
        });
        break;
      case "mind.proposal.executed":
        proposals.get(id)?.executions.push({
          eventId: e.id,
          outcome: p(e, "outcome"),
          by: e.header.actor,
          resultRef: p(e, "resultRef"),
          detail: p(e, "detail"),
          wall,
        });
        break;
    }
  }
  for (const r of runs.values())
    r.status = r.finished?.status ?? r.report?.status ?? (r.starts.length ? "running" : "queued");
  return runs;
}

/**
 * Effective decision for a proposal: deny-overrides (any valid reject wins), decisions must be bound to the
 * proposal's params hash, and optionally the approver must not be the person who requested the run.
 */
export function effectiveDecision(
  proposal: ProposalRecord,
  requester: string | null,
  policy: Policy,
): {
  state: "pending" | "approved" | "rejected";
  by: string | null;
  eventId: string | null;
  ignored: string[];
} {
  const ignored: string[] = [];
  const valid = proposal.decisions.filter((d) => {
    if (d.paramsHash !== proposal.paramsHash) {
      ignored.push(`${d.eventId.slice(0, 12)}: decision is bound to different parameters`);
      return false;
    }
    if (policy.requireDistinctApprover && d.decision === "approve" && d.by === requester) {
      ignored.push(`${d.eventId.slice(0, 12)}: the requester may not approve their own run`);
      return false;
    }
    return true;
  });
  const reject = valid.find((d) => d.decision === "reject");
  if (reject) return { state: "rejected", by: reject.by, eventId: reject.eventId, ignored };
  const approve = valid.find((d) => d.decision === "approve");
  if (approve) return { state: "approved", by: approve.by, eventId: approve.eventId, ignored };
  return { state: "pending", by: null, eventId: null, ignored };
}

/** Latest VALID policy in linearization order, or the default. */
export function currentPolicy(kernel: Kernel): {
  policy: Policy;
  eventId: string | null;
  by: string | null;
} {
  let out: { policy: Policy; eventId: string | null; by: string | null } = {
    policy: DEFAULT_POLICY,
    eventId: null,
    by: null,
  };
  for (const e of kernel.linearized()) {
    if (e.header.type !== "mind.policy.set" || kernel.eventStatus(e.id) !== "VALID") continue;
    const rest = Object.fromEntries(Object.entries(e.payload).filter(([key]) => key !== "note"));
    const parsed = PolicySchema.safeParse(rest);
    if (parsed.success) out = { policy: parsed.data, eventId: e.id, by: asText(e.header.actor) };
  }
  return out;
}
