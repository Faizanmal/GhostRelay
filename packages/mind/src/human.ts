/**
 * Human-side GhostMind operations, run on a person's device with their own key.
 *
 * Execution of an approved proposal is deterministic code on the approver's device: it re-checks the proposal
 * (recorded by an agent device, hash of the recorded action equals the approved hash, Guardian allowed it, the
 * current policy still allows the kind, an effective approval exists, not yet executed) and only then calls the
 * host's executor. Executors must be idempotent (derive record ids from the proposal id).
 */
import type { CanonicalValue, Kernel } from "@ghostrelay/kernel/core";
import { z } from "zod";
import { currentPolicy, effectiveDecision, foldRuns, type ProposalRecord } from "./monitor";
import { hashValue } from "./untrusted";
import {
  DEFAULT_BUDGET,
  PolicySchema,
  RunRequestSchema,
  type Action,
  type Budget,
  type Policy,
} from "./schema";

export class MindError extends Error {
  override readonly name = "MindError";
}

export function newRunId(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return `mr-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export async function requestRun(
  kernel: Kernel,
  input: { question: string; assetId: string | null; incidentId: string | null; budget?: Budget },
  runId = newRunId(),
): Promise<string> {
  const request = RunRequestSchema.parse({ ...input, budget: input.budget ?? DEFAULT_BUDGET });
  await kernel.append({
    type: "mind.run.requested",
    aggregate: { type: "mind_run", id: runId },
    payload: request,
  });
  return runId;
}

export async function setPolicy(kernel: Kernel, policy: Policy, note = ""): Promise<void> {
  const p = PolicySchema.parse(policy);
  await kernel.append({
    type: "mind.policy.set",
    aggregate: { type: "mind_policy", id: "policy" },
    payload: { ...(p as unknown as Record<string, CanonicalValue>), note: note.slice(0, 300) },
  });
}

function proposalOf(
  kernel: Kernel,
  proposalId: string,
): { p: ProposalRecord; requester: string | null } {
  for (const r of foldRuns(kernel).values()) {
    const p = r.proposals.find((x) => x.proposalId === proposalId);
    if (p) return { p, requester: r.requested?.by ?? null };
  }
  throw new MindError(`proposal ${proposalId} is not in the ledger`);
}

/** Checks that the proposal is authentic and executable as recorded. Returns problems (empty when fine). */
export function proposalProblems(kernel: Kernel, p: ProposalRecord): string[] {
  const problems: string[] = [];
  const ev = kernel.getEvents([p.eventId])[0];
  if (!ev) problems.push("proposal event is missing");
  else {
    const roles = kernel.rolesAt([ev.id], ev.header.dev, ev.header.actor);
    if (roles?.size !== 1 || !roles.has("agent"))
      problems.push("proposal was not recorded by an agent device");
  }
  if (!p.hashOk || hashValue(p.action) !== p.paramsHash)
    problems.push("recorded action does not match its parameter hash");
  if (p.guardian.verdict !== "allow")
    problems.push(`Guardian denied this proposal: ${p.guardian.reasons.join("; ")}`);
  return problems;
}

export const DecisionInput = z
  .object({
    proposalId: z.string().min(1).max(60),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(500),
  })
  .strict();

export async function decide(
  kernel: Kernel,
  actor: string,
  input: z.infer<typeof DecisionInput>,
): Promise<void> {
  const d = DecisionInput.parse(input);
  const { p, requester } = proposalOf(kernel, d.proposalId);
  if (d.decision === "approve") {
    const problems = proposalProblems(kernel, p);
    if (problems.length) throw new MindError(problems.join("; "));
    const { policy } = currentPolicy(kernel);
    if (policy.requireDistinctApprover && actor === requester)
      throw new MindError(
        "the workspace policy requires someone other than the requester to approve",
      );
  }
  await kernel.append({
    type: "mind.proposal.decided",
    aggregate: { type: "mind_proposal", id: p.proposalId },
    payload: { runId: p.runId, decision: d.decision, paramsHash: p.paramsHash, note: d.note },
  });
}

export interface ActionExecutor {
  /** Perform the action. Must be idempotent for the same proposal id. Returns the created or changed record. */
  execute(
    action: Action,
    ctx: { proposalId: string; runId: string },
  ): Promise<{ resultRef: string | null; detail: string }>;
}

export async function executeApproved(
  kernel: Kernel,
  proposalId: string,
  executor: ActionExecutor,
): Promise<{ outcome: "done" | "failed" | "skipped"; resultRef: string | null; detail: string }> {
  const { p, requester } = proposalOf(kernel, proposalId);
  if (p.executions.some((x) => x.outcome === "done")) {
    const done = p.executions.find((x) => x.outcome === "done");
    return { outcome: "skipped", resultRef: done?.resultRef ?? null, detail: "already executed" };
  }
  const { policy } = currentPolicy(kernel);
  const decision = effectiveDecision(p, requester, policy);
  const problems = proposalProblems(kernel, p);
  if (decision.state !== "approved") problems.push(`proposal is ${decision.state}, not approved`);
  if (!policy.allowedActions.includes(p.action.kind))
    problems.push(`the current policy no longer allows ${p.action.kind}`);
  let result: { outcome: "done" | "failed" | "skipped"; resultRef: string | null; detail: string };
  if (problems.length)
    result = { outcome: "skipped", resultRef: null, detail: problems.join("; ").slice(0, 300) };
  else {
    try {
      const r = await executor.execute(p.action, { proposalId: p.proposalId, runId: p.runId });
      result = { outcome: "done", resultRef: r.resultRef, detail: r.detail.slice(0, 300) };
    } catch (e) {
      result = { outcome: "failed", resultRef: null, detail: (e as Error).message.slice(0, 300) };
    }
  }
  await kernel.append({
    type: "mind.proposal.executed",
    aggregate: { type: "mind_proposal", id: p.proposalId },
    payload: {
      runId: p.runId,
      outcome: result.outcome,
      kind: p.action.kind,
      resultRef: result.resultRef,
      detail: result.detail,
    },
  });
  return result;
}
