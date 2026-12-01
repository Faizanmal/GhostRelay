/**
 * The `flow` projector (sole owner of `wf_*` tables). A pure fold, so instance state is a deterministic
 * function of the ledger (P-WF-1):
 * - definitions: every published version is compiled here (pure), kept immutable, listed as history;
 * - instances: only the owner device at the current epoch advances an instance (P-WF-7); terminal states
 *   absorb everything (P-WF-4); effects reported by non-owners or stale epochs flag `duplicateRisk`;
 * - approvals: bound to a params hash; a rejection that did not see the approval wins while the guarded step
 *   has not started (deny-overrides).
 */
import {
  asText,
  type CanonicalValue,
  type Payload,
  type ProjectedEvent,
  type ProjectionContext,
  type Projector,
  type Row,
} from "@ghostrelay/kernel/core";
import { compile, successor, type WorkflowIR } from "./compile";
import { FLOW_EVENT_TYPES } from "./events";

export const FLOW_TABLES = ["wf_definitions", "wf_versions", "wf_instances"] as const;
export const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const OWNER_EVENTS = new Set([
  "workflow.step.started",
  "workflow.step.completed",
  "workflow.step.failed",
  "workflow.step.deferred",
  "workflow.step.deadlettered",
  "workflow.approval.requested",
  "workflow.instance.finished",
]);
const MAX_LOG = 30;

// Type aliases (not interfaces) so they are assignable to CanonicalValue.
/* eslint-disable @typescript-eslint/consistent-type-definitions */
export type StepState = "running" | "completed" | "failed" | "deferred" | "dead" | "approval";
export type Step = {
  key: string;
  nodeId: string;
  state: StepState;
  attempts: number;
  generation: number;
  input: CanonicalValue;
  output: CanonicalValue;
  port: string | null;
  error: string | null;
  retryAt: number | null;
  deferReason: string | null;
  until: number | null;
  deadReason: string | null;
  firstAt: number;
  lastAt: number;
  approval: {
    prompt: string;
    preview: CanonicalValue;
    paramsHash: string;
    expiresAt: number;
    decision: string | null;
    decidedBy: string | null;
    decidedRef: { dev: string; seq: number } | null;
    note: string;
    conflict: boolean;
  } | null;
  log: { type: string; at: number; by: string; attempt: number | null; detail: string }[];
};
export type Scope = {
  trigger: CanonicalValue;
  vars: Record<string, CanonicalValue>;
  nodes: Record<string, CanonicalValue>;
  instance: { id: string; defId: string; version: number; startedAt: number };
};
/* eslint-enable @typescript-eslint/consistent-type-definitions */

const str = (p: Payload, k: string): string => (typeof p[k] === "string" ? p[k] : "");
const num = (p: Payload, k: string): number => (typeof p[k] === "number" ? p[k] : 0);

export function versionKey(defId: string, version: number): string {
  return `${defId}@${String(version)}`;
}

/** IR of a published version, from the projection. */
export function irOf(
  src: { get(table: string, id: string): Row | undefined },
  defId: string,
  version: number,
): WorkflowIR | null {
  const row = src.get("wf_versions", versionKey(defId, version));
  return (row?.["ir"] as unknown as WorkflowIR | null | undefined) ?? null;
}

function definition(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const row = ctx.get("wf_definitions", id);
  if (e.header.type === "workflow.definition.enabled") {
    if (row) ctx.put("wf_definitions", { ...row, enabled: p["enabled"] === true, lastEvent: e.id });
    return;
  }
  const version = num(p, "version");
  const vkey = versionKey(id, version);
  if (ctx.get("wf_versions", vkey)) return; // published versions are immutable; a duplicate number is ignored
  const compiled = compile(p["graph"]);
  const ir = compiled.ok ? compiled.ir : null;
  const valid = ir !== null && ir.hash === str(p, "irHash");
  ctx.put("wf_versions", {
    id: vkey,
    defId: id,
    version,
    graph: p["graph"] ?? null,
    ir: valid ? (ir as unknown as CanonicalValue) : null,
    irHash: str(p, "irHash"),
    valid,
    issues: compiled.issues.map((i) => `${i.nodeId ?? "graph"}: ${i.message}`).slice(0, 20),
    templateId: p["templateId"] ?? null,
    note: str(p, "note"),
    by: e.header.actor,
    publishedLamport: e.header.lamport,
    at: num(p, "at"),
    lastEvent: e.id,
  });
  const versions = ((row?.["versions"] as number[] | undefined) ?? [])
    .concat(version)
    .sort((a, b) => a - b);
  const graphName = (p["graph"] as { name?: unknown } | null)?.name;
  ctx.put("wf_definitions", {
    id,
    name: typeof graphName === "string" ? graphName : id,
    versions,
    latest: Math.max(...versions),
    latestValid: valid
      ? Math.max(version, Number(row?.["latestValid"] ?? 0))
      : Number(row?.["latestValid"] ?? 0),
    enabled: row ? row["enabled"] === true : true,
    publishedBy: e.header.actor,
    publisherDev: row ? asText(row["publisherDev"]) : e.header.dev,
    lastEvent: e.id,
  });
}

function logEntry(
  step: Step,
  e: ProjectedEvent,
  at: number,
  attempt: number | null,
  detail: string,
): Step["log"] {
  return [
    ...step.log,
    {
      type: e.header.type.replace("workflow.", ""),
      at,
      by: e.header.actor,
      attempt,
      detail: detail.slice(0, 300),
    },
  ].slice(-MAX_LOG);
}

function blankStep(key: string, nodeId: string, at: number): Step {
  return {
    key,
    nodeId,
    state: "running",
    attempts: 0,
    generation: 0,
    input: null,
    output: null,
    port: null,
    error: null,
    retryAt: null,
    deferReason: null,
    until: null,
    deadReason: null,
    firstAt: at,
    lastAt: at,
    approval: null,
    log: [],
  };
}

export function deriveStatus(row: Row): string {
  const status = asText(row["status"]);
  if (TERMINAL.has(status)) return status;
  const cursor = row["cursor"];
  if (typeof cursor !== "string") return "running";
  const steps = row["steps"] as unknown as Record<string, Step>;
  const s = steps[`${row.id}:${cursor}`];
  if (!s) return "running";
  if (s.state === "approval") return "waiting_approval";
  if (s.state === "dead") return "dead_letter";
  if (s.state === "deferred")
    return s.deferReason === "delay" || s.deferReason === "retry" ? "waiting" : "deferred";
  if (s.state === "failed") return "waiting";
  return "running";
}

function instance(e: ProjectedEvent, ctx: ProjectionContext): void {
  const p = e.payload;
  const id = e.header.agg.id;
  const at = num(p, "at");
  const row = ctx.get("wf_instances", id);
  const t = e.header.type;

  if (t === "workflow.instance.started") {
    if (row) {
      // Concurrent duplicate start (two devices saw the trigger before syncing): the first in linearization wins.
      ctx.put("wf_instances", {
        ...row,
        duplicateStarts: [
          ...new Set([...((row["duplicateStarts"] as string[] | undefined) ?? []), e.header.dev]),
        ].sort(),
        lastEvent: e.id,
      });
      return;
    }
    const defId = str(p, "defId");
    const version = num(p, "version");
    const ir = irOf(ctx, defId, version);
    const trigger = (p["trigger"] as Record<string, CanonicalValue> | null) ?? {};
    const scope: Scope = {
      trigger: trigger["data"] ?? null,
      vars: {},
      nodes: {},
      instance: { id, defId, version, startedAt: at },
    };
    const base: Row = {
      id,
      defId,
      version,
      irHash: str(p, "irHash"),
      invalidDefinition: ir?.hash !== str(p, "irHash"),
      owner: e.header.dev,
      ownerActor: e.header.actor,
      epoch: num(p, "epoch") || 1,
      status: ir?.hash !== str(p, "irHash") ? "failed" : "running",
      endReason: !ir
        ? "definition version not found or invalid"
        : ir.hash !== str(p, "irHash")
          ? "IR hash mismatch"
          : "",
      cursor: ir ? ir.trigger : null,
      triggerKind: asText(trigger["kind"] ?? "manual"),
      triggerEventId: trigger["eventId"] ?? null,
      scope: scope,
      steps: {},
      stepOrder: [],
      stepsRun: 0,
      startedAt: at,
      updatedAt: at,
      endedAt: null,
      duplicateRisk: [],
      duplicateStarts: [],
      ignored: 0,
      lastEvent: e.id,
    };
    ctx.put("wf_instances", base);
    return;
  }
  if (!row) return;
  const status = asText(row["status"]);
  const ignore = (why: string, risk = false) => {
    ctx.put("wf_instances", {
      ...row,
      ignored: Number(row["ignored"] ?? 0) + 1,
      ...(risk
        ? {
            duplicateRisk: [
              ...((row["duplicateRisk"] as string[] | undefined) ?? []),
              `${str(p, "stepKey") || t}: ${why}`,
            ].slice(-20),
          }
        : {}),
      lastEvent: e.id,
    });
  };
  const ir = irOf(ctx, asText(row["defId"]), Number(row["version"]));
  const nodeIdOf = (key: string) => key.slice(id.length + 1);
  // An effect reported where it cannot count may still have happened externally: flag it.
  const isEffect =
    Boolean(ir?.nodes[str(p, "nodeId")]?.effect) &&
    (t === "workflow.step.started" || t === "workflow.step.completed");
  if (TERMINAL.has(status)) {
    ignore(`after ${status}`, isEffect);
    return;
  }
  if (OWNER_EVENTS.has(t)) {
    if (e.header.dev !== row["owner"]) {
      ignore(`reported by non-owner device ${e.header.dev.slice(0, 8)}`, isEffect);
      return;
    }
    if (num(p, "epoch") !== Number(row["epoch"])) {
      ignore(`stale epoch ${String(num(p, "epoch"))} < ${asText(row["epoch"])}`, isEffect);
      return;
    }
  }
  if (!ir) return;
  const steps = { ...(row["steps"] as unknown as Record<string, Step>) };
  const order = [...((row["stepOrder"] as string[] | undefined) ?? [])];
  const scope = row["scope"] as unknown as Scope;
  const key = str(p, "stepKey");
  const existing = key ? steps[key] : undefined;
  const touch = (s: Step) => {
    if (!steps[s.key]) order.push(s.key);
    steps[s.key] = { ...s, lastAt: Math.max(s.lastAt, at) };
  };
  let cursor = row["cursor"] as string | null;
  let nextScope = scope;
  let stepsRun = Number(row["stepsRun"] ?? 0);
  let newStatus = status;
  let endReason = asText(row["endReason"] ?? "");
  let endedAt = row["endedAt"] as number | null;
  let epoch = Number(row["epoch"]);
  let owner = asText(row["owner"]);
  const keyMatchesCursor = key !== "" && cursor !== null && key === `${id}:${cursor}`;

  switch (t) {
    case "workflow.step.started": {
      if (!keyMatchesCursor) {
        ignore("not the current step");
        return;
      }
      const s = existing ?? blankStep(key, str(p, "nodeId"), at);
      touch({
        ...s,
        state: "running",
        attempts: num(p, "attempt"),
        input: p["input"] ?? null,
        retryAt: null,
        deferReason: null,
        until: null,
        error: null,
        log: logEntry(s, e, at, num(p, "attempt"), ""),
      });
      break;
    }
    case "workflow.step.completed": {
      if (!keyMatchesCursor) {
        ignore("not the current step");
        return;
      }
      const s = existing ?? blankStep(key, str(p, "nodeId"), at);
      if (s.state === "dead") {
        ignore("step is dead-lettered");
        return;
      }
      const port = str(p, "port");
      const node = ir.nodes[s.nodeId];
      if (!node || !(port in node.next)) {
        ignore(`unknown port ${port}`);
        return;
      }
      if (s.state === "approval" && port !== "timeout") {
        ignore("approvals complete by decision");
        return;
      }
      const output = p["output"] ?? null;
      touch({ ...s, state: "completed", port, output, log: logEntry(s, e, at, null, port) });
      nextScope = {
        ...scope,
        nodes: { ...scope.nodes, [s.nodeId]: output },
        vars:
          node.type === "transform" &&
          output &&
          typeof output === "object" &&
          !Array.isArray(output)
            ? {
                ...scope.vars,
                ...((output as Record<string, CanonicalValue>)["vars"] as
                  Record<string, CanonicalValue> | undefined),
              }
            : scope.vars,
      };
      cursor = successor(ir, s.nodeId, port);
      stepsRun++;
      break;
    }
    case "workflow.step.failed": {
      if (!keyMatchesCursor || !existing) {
        ignore("not the current step");
        return;
      }
      touch({
        ...existing,
        state: "failed",
        error: str(p, "error"),
        retryAt: (p["retryAt"] as number | null) ?? null,
        log: logEntry(existing, e, at, num(p, "attempt"), str(p, "error")),
      });
      break;
    }
    case "workflow.step.deferred": {
      if (!keyMatchesCursor) {
        ignore("not the current step");
        return;
      }
      const s = existing ?? blankStep(key, str(p, "nodeId"), at);
      touch({
        ...s,
        state: "deferred",
        deferReason: str(p, "reason"),
        until: (p["until"] as number | null) ?? null,
        log: logEntry(s, e, at, null, str(p, "reason")),
      });
      break;
    }
    case "workflow.step.deadlettered": {
      if (!keyMatchesCursor) {
        ignore("not the current step");
        return;
      }
      const s = existing ?? blankStep(key, str(p, "nodeId"), at);
      touch({
        ...s,
        state: "dead",
        deadReason: str(p, "reason"),
        error: str(p, "error"),
        log: logEntry(s, e, at, null, `${str(p, "reason")}: ${str(p, "error")}`),
      });
      break;
    }
    case "workflow.approval.requested": {
      if (!keyMatchesCursor) {
        ignore("not the current step");
        return;
      }
      const s = existing ?? blankStep(key, str(p, "nodeId"), at);
      touch({
        ...s,
        state: "approval",
        input: p["preview"] ?? null,
        approval: {
          prompt: str(p, "prompt"),
          preview: p["preview"] ?? null,
          paramsHash: str(p, "paramsHash"),
          expiresAt: num(p, "expiresAt"),
          decision: null,
          decidedBy: null,
          decidedRef: null,
          note: "",
          conflict: false,
        },
        log: logEntry(s, e, at, null, ""),
      });
      break;
    }
    case "workflow.approval.decided": {
      if (!existing?.approval) {
        ignore("no approval was requested for this step");
        return;
      }
      if (existing.approval.paramsHash !== str(p, "paramsHash")) {
        ignore("approval params do not match the request");
        return;
      }
      const decision = str(p, "decision");
      const port = decision === "approve" ? "approved" : "rejected";
      const decided = {
        ...existing.approval,
        decision,
        decidedBy: e.header.actor,
        decidedRef: { dev: e.header.dev, seq: e.header.seq },
        note: str(p, "note"),
      };
      if (existing.state === "approval") {
        touch({
          ...existing,
          state: "completed",
          port,
          output: { decision, by: e.header.actor, note: str(p, "note") },
          approval: decided,
          log: logEntry(existing, e, at, null, decision),
        });
        cursor = successor(ir, existing.nodeId, port);
        stepsRun++;
        break;
      }
      // Already decided: a concurrent rejection overrides an approval while the guarded step has not started.
      const prior = existing.approval.decidedRef;
      const concurrent = prior !== null && !ctx.sees(prior);
      const approvedNext = successor(ir, existing.nodeId, "approved");
      const nextStarted = approvedNext !== null && steps[`${id}:${approvedNext}`] !== undefined;
      if (
        decision === "reject" &&
        existing.approval.decision === "approve" &&
        concurrent &&
        cursor === approvedNext &&
        !nextStarted
      ) {
        touch({
          ...existing,
          port: "rejected",
          output: { decision, by: e.header.actor, note: str(p, "note") },
          approval: { ...decided, conflict: true },
          log: logEntry(existing, e, at, null, "reject overrides a concurrent approval"),
        });
        cursor = successor(ir, existing.nodeId, "rejected");
        break;
      }
      touch({
        ...existing,
        approval: { ...existing.approval, conflict: existing.approval.conflict || concurrent },
        log: logEntry(
          existing,
          e,
          at,
          null,
          `${decision} ignored: already ${existing.approval.decision ?? "decided"}`,
        ),
      });
      break;
    }
    case "workflow.deadletter.resolved": {
      if (existing?.state !== "dead") {
        ignore("step is not in the dead-letter queue");
        return;
      }
      const action = str(p, "action");
      if (action === "retry") {
        touch({
          ...existing,
          state: "failed",
          attempts: 0,
          generation: existing.generation + 1,
          retryAt: null,
          deadReason: null,
          error: null,
          log: logEntry(existing, e, at, null, "retry"),
        });
      } else if (action === "skip") {
        const node = ir.nodes[existing.nodeId];
        const port = node ? (Object.keys(node.next)[0] ?? "next") : "next";
        touch({
          ...existing,
          state: "completed",
          port,
          output: { skipped: true, by: e.header.actor },
          log: logEntry(existing, e, at, null, "skip"),
        });
        nextScope = { ...scope, nodes: { ...scope.nodes, [existing.nodeId]: { skipped: true } } };
        cursor = node ? successor(ir, existing.nodeId, port) : null;
      } else {
        touch({ ...existing, log: logEntry(existing, e, at, null, "abort") });
        newStatus = "failed";
        endReason = `aborted by ${e.header.actor} at ${nodeIdOf(existing.key)}`;
        endedAt = at;
      }
      break;
    }
    case "workflow.instance.finished":
      // Completion is valid at an end node or past the last node (open port); failure may be declared anywhere.
      if (str(p, "status") === "completed" && cursor !== null && ir.nodes[cursor]?.type !== "end") {
        ignore("instance has not reached its end");
        return;
      }
      newStatus = str(p, "status");
      endReason = str(p, "reason");
      endedAt = at;
      break;
    case "workflow.instance.cancelled":
      newStatus = "cancelled";
      endReason = `cancelled by ${e.header.actor}: ${str(p, "reason")}`;
      endedAt = at;
      break;
    case "workflow.instance.takeover":
      if (num(p, "epoch") <= epoch) {
        ignore("takeover epoch is not higher");
        return;
      }
      epoch = num(p, "epoch");
      owner = str(p, "owner");
      break;
  }
  const next: Row = {
    ...row,
    steps: steps,
    stepOrder: order,
    scope: nextScope,
    cursor,
    stepsRun,
    status: newStatus,
    endReason,
    endedAt,
    epoch,
    owner,
    updatedAt: Math.max(Number(row["updatedAt"] ?? 0), at),
    lastEvent: e.id,
  };
  ctx.put("wf_instances", { ...next, status: deriveStatus(next) });
}

export const flowProjector: Projector = {
  name: "flow",
  version: 1,
  tables: FLOW_TABLES,
  indexes: { wf_instances: ["defId", "status"], wf_versions: ["defId"] },
  handles: FLOW_EVENT_TYPES,
  apply(e, ctx) {
    if (e.header.agg.type === "wf_def") definition(e, ctx);
    else instance(e, ctx);
  },
};

export function stepsOf(row: Row): Step[] {
  const steps = row["steps"] as unknown as Record<string, Step>;
  return ((row["stepOrder"] as string[] | undefined) ?? [])
    .map((k) => steps[k])
    .filter((s): s is Step => s !== undefined);
}
