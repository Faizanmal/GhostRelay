/**
 * FlowEngine commands (R1.3, R5.5, R7): validated against the projection, appended as signed events.
 */
import { asText, sha256Hex, utf8 } from "@ghostrelay/kernel/core";
import { compile, type Issue } from "./compile";
import type { Value } from "./expr";
import { stepsOf, TERMINAL, versionKey } from "./projector";
import { instanceIdFor, type FlowLedger } from "./runtime";

export interface FlowContext {
  ledger: FlowLedger;
  deviceId: string;
  now: () => number;
}

export class FlowError extends Error {
  override readonly name = "FlowError";
  constructor(
    readonly code: "ValidationError" | "NotFound" | "PreconditionFailed",
    message: string,
    readonly issues: Issue[] = [],
  ) {
    super(message);
  }
}

const fail = (code: FlowError["code"], msg: string, issues: Issue[] = []): never => {
  throw new FlowError(code, msg, issues);
};

function randomId(prefix: string): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** Publish a new immutable version. Returns the version number. */
export async function publish(
  ctx: FlowContext,
  input: { defId?: string; graph: unknown; templateId?: string | null; note?: string },
): Promise<{ defId: string; version: number; irHash: string }> {
  const r = compile(input.graph);
  if (!r.ok)
    fail(
      "ValidationError",
      `the workflow has ${String(r.issues.filter((i) => i.severity === "error").length)} error(s)`,
      r.issues,
    );
  if (!r.ok) throw new Error("unreachable");
  const defId = input.defId ?? randomId("wf");
  const row = ctx.ledger.get("wf_definitions", defId);
  const version = Number(row?.["latest"] ?? 0) + 1;
  await ctx.ledger.append({
    type: "workflow.definition.published",
    aggregate: { type: "wf_def", id: defId },
    payload: {
      version,
      graph: r.graph as never,
      irHash: r.ir.hash,
      templateId: input.templateId ?? null,
      note: (input.note ?? "").slice(0, 500),
      at: ctx.now(),
    },
  });
  return { defId, version, irHash: r.ir.hash };
}

export async function setEnabled(ctx: FlowContext, defId: string, enabled: boolean): Promise<void> {
  if (!ctx.ledger.get("wf_definitions", defId)) fail("NotFound", "workflow not found");
  await ctx.ledger.append({
    type: "workflow.definition.enabled",
    aggregate: { type: "wf_def", id: defId },
    payload: { enabled, at: ctx.now() },
  });
}

/** Manual (or test) start of the latest valid version. The starting device owns the instance. */
export async function startManual(
  ctx: FlowContext,
  defId: string,
  input: Value = null,
  version?: number,
): Promise<string> {
  const def = ctx.ledger.get("wf_definitions", defId) ?? fail("NotFound", "workflow not found");
  const v = version ?? Number(def["latestValid"]);
  const vrow = ctx.ledger.get("wf_versions", versionKey(defId, v));
  if (vrow?.["valid"] !== true) fail("PreconditionFailed", "no valid published version");
  const ir = vrow?.["ir"] as {
    trigger: string;
    nodes: Record<string, { type: string }>;
    hash: string;
  } | null;
  if (ir?.nodes[ir.trigger]?.type !== "trigger.manual")
    fail("PreconditionFailed", "this workflow does not have a manual trigger");
  const id = instanceIdFor(defId, v, `manual:${randomId("m")}`);
  await ctx.ledger.append({
    type: "workflow.instance.started",
    aggregate: { type: "wf_instance", id },
    payload: {
      defId,
      version: v,
      irHash: String(ir?.hash),
      trigger: { kind: "manual", eventId: null, slot: null, data: { input } },
      epoch: 1,
      at: ctx.now(),
    },
  });
  return id;
}

export async function decideApproval(
  ctx: FlowContext,
  instanceId: string,
  stepKey: string,
  decision: "approve" | "reject",
  note = "",
): Promise<void> {
  const row = ctx.ledger.get("wf_instances", instanceId) ?? fail("NotFound", "instance not found");
  const step = stepsOf(row).find((s) => s.key === stepKey);
  if (!step?.approval) fail("NotFound", "no approval request for this step");
  if (step?.state !== "approval")
    fail("PreconditionFailed", "this approval is already decided or expired");
  await ctx.ledger.append({
    type: "workflow.approval.decided",
    aggregate: { type: "wf_instance", id: instanceId },
    payload: {
      stepKey,
      decision,
      paramsHash: String(step?.approval?.paramsHash),
      note: note.slice(0, 500),
      at: ctx.now(),
    },
  });
}

export async function resolveDeadLetter(
  ctx: FlowContext,
  instanceId: string,
  stepKey: string,
  action: "retry" | "skip" | "abort",
  note = "",
): Promise<void> {
  const row = ctx.ledger.get("wf_instances", instanceId) ?? fail("NotFound", "instance not found");
  if (stepsOf(row).find((s) => s.key === stepKey)?.state !== "dead")
    fail("PreconditionFailed", "this step is not in the dead-letter queue");
  await ctx.ledger.append({
    type: "workflow.deadletter.resolved",
    aggregate: { type: "wf_instance", id: instanceId },
    payload: { stepKey, action, note: note.slice(0, 500), at: ctx.now() },
  });
}

export async function cancelInstance(
  ctx: FlowContext,
  instanceId: string,
  reason: string,
): Promise<void> {
  const row = ctx.ledger.get("wf_instances", instanceId) ?? fail("NotFound", "instance not found");
  if (TERMINAL.has(asText(row["status"])))
    fail("PreconditionFailed", `instance is already ${asText(row["status"])}`);
  await ctx.ledger.append({
    type: "workflow.instance.cancelled",
    aggregate: { type: "wf_instance", id: instanceId },
    payload: { reason: reason.slice(0, 500), at: ctx.now() },
  });
}

/** Move ownership to this device at a higher epoch (fencing). Results the old owner records later are ignored. */
export async function takeover(
  ctx: FlowContext,
  instanceId: string,
  reason: string,
): Promise<number> {
  const row = ctx.ledger.get("wf_instances", instanceId) ?? fail("NotFound", "instance not found");
  if (TERMINAL.has(asText(row["status"]))) fail("PreconditionFailed", "instance has ended");
  const epoch = Number(row["epoch"]) + 1;
  await ctx.ledger.append({
    type: "workflow.instance.takeover",
    aggregate: { type: "wf_instance", id: instanceId },
    payload: { owner: ctx.deviceId, epoch, reason: reason.slice(0, 500), at: ctx.now() },
  });
  return epoch;
}

/** Content hash of a graph (drafts vs published versions). */
export function graphHash(graph: unknown): string {
  return sha256Hex(utf8(JSON.stringify(graph)));
}
