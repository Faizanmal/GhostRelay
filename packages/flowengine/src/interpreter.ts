/**
 * Pure interpreter: the next action of an instance from its projected state, its IR and the current time.
 * No I/O, no clock reads, no randomness: the runtime turns actions into ledger events and connector calls.
 */
import {
  asText,
  canonicalJson,
  sha256Hex,
  utf8,
  type CanonicalValue,
  type Row,
} from "@ghostrelay/kernel/core";
import type { IrNode, WorkflowIR } from "./compile";
import { evaluate, renderTemplate, truthy, type Expr, type Value } from "./expr";
import { TERMINAL, type Scope, type Step } from "./projector";

export type PlanAction =
  | { kind: "none"; reason: string }
  | { kind: "wait"; until: number; reason: string }
  | { kind: "finish"; status: "completed" | "failed"; reason: string }
  | { kind: "complete"; stepKey: string; nodeId: string; port: string; output: Value }
  | { kind: "defer"; stepKey: string; nodeId: string; reason: "delay"; until: number }
  | {
      kind: "request-approval";
      stepKey: string;
      nodeId: string;
      prompt: string;
      preview: Value;
      paramsHash: string;
      expiresAt: number;
    }
  | {
      kind: "execute";
      stepKey: string;
      nodeId: string;
      node: IrNode;
      attempt: number;
      input: Value;
      idempotencyKey: string;
      deferred: boolean;
    }
  | {
      kind: "deadletter";
      stepKey: string;
      nodeId: string;
      reason: "attempts" | "ambiguous" | "budget" | "permanent" | "approval-mismatch";
      error: string;
    };

export const hashValue = (v: Value): string => sha256Hex(utf8(canonicalJson(v)));

export function scopeValue(scope: Scope): Value {
  return scope;
}

export function idempotencyKey(stepKey: string, generation: number): string {
  return sha256Hex(utf8(`${stepKey}#${String(generation)}`));
}

/** Deterministic backoff: base·2^(attempt−1), capped at 1 h, plus jitter in [0, delay/2) from a hash. */
export function backoffMs(node: IrNode, stepKey: string, attempt: number): number {
  const base = node.retry.backoffSeconds * 1000 * 2 ** Math.max(0, attempt - 1);
  const delay = Math.min(3_600_000, base);
  const jitter =
    Number.parseInt(sha256Hex(utf8(`${stepKey}|${String(attempt)}`)).slice(0, 8), 16) %
    Math.max(1, Math.floor(delay / 2));
  return delay + jitter;
}

/** Resolved connector input of an effect node (templates rendered, expressions evaluated). */
export function resolveInput(node: IrNode, scope: Value): Value {
  const c = node.config;
  const lookup = (path: CanonicalValue | undefined): Value => {
    if (typeof path !== "string") return null;
    let cur: Value = scope;
    for (const part of path.split(".")) {
      cur =
        cur && typeof cur === "object" && !Array.isArray(cur)
          ? ((cur as Record<string, Value>)[part] ?? null)
          : null;
    }
    return typeof cur === "string" ? cur : null;
  };
  switch (node.type) {
    case "task":
      return {
        title: renderTemplate(asText(c["title"]), scope, 200),
        description: renderTemplate(asText(c["description"] ?? ""), scope, 2000),
        priority: c["priority"] ?? "normal",
        assetId: lookup(c["assetIdVar"]),
      };
    case "incident":
      return {
        title: renderTemplate(asText(c["title"]), scope, 200),
        severity: c["severity"] ?? 3,
        assetId: lookup(c["assetIdVar"]),
      };
    case "notify":
      return {
        title: renderTemplate(asText(c["title"]), scope, 200),
        body: renderTemplate(asText(c["body"] ?? ""), scope, 2000),
        level: c["level"] ?? "info",
      };
    case "ai":
      return {
        prompt: renderTemplate(asText(c["prompt"]), scope, 4000),
        maxTokens: c["maxTokens"] ?? 400,
        locality: c["locality"] ?? "edge",
      };
    case "knowledge":
      return {
        query: renderTemplate(asText(c["query"]), scope, 300),
        source: c["source"] ?? "offline",
        collection: c["collection"] ?? null,
        limit: c["limit"] ?? 3,
      };
    case "http": {
      const body = c["body"];
      return {
        method: c["method"] ?? "GET",
        url: c["url"] ?? "",
        body: body === null || body === undefined ? null : evaluate(body as Expr, scope).value,
      };
    }
    default:
      return null;
  }
}

function pure(node: IrNode, scope: Value): { port: string; output: Value } {
  switch (node.type) {
    case "condition":
      return {
        port: truthy(evaluate(node.config["expr"] as Expr, scope).value) ? "true" : "false",
        output: null,
      };
    case "transform": {
      const vars: Record<string, Value> = {};
      for (const [k, e] of Object.entries(node.config["assign"] as Record<string, Expr>))
        vars[k] = evaluate(e, scope).value;
      return { port: "next", output: { vars } };
    }
    default:
      return { port: "next", output: null };
  }
}

export interface PlanContext {
  now: number;
}

/** The next action for an instance. Deterministic in (ir, row, now). */
export function plan(ir: WorkflowIR, row: Row, ctx: PlanContext): PlanAction {
  const status = asText(row["status"]);
  if (TERMINAL.has(status)) return { kind: "none", reason: status };
  if (row["invalidDefinition"] === true)
    return { kind: "finish", status: "failed", reason: "invalid definition" };
  const cursor = row["cursor"];
  if (typeof cursor !== "string")
    return { kind: "finish", status: "completed", reason: "reached the end of the graph" };
  const node = ir.nodes[cursor];
  if (!node)
    return { kind: "finish", status: "failed", reason: `node ${cursor} missing from the IR` };
  const steps = row["steps"] as unknown as Record<string, Step>;
  const stepKey = `${row.id}:${cursor}`;
  const step = steps[stepKey];
  const scope = scopeValue(row["scope"] as unknown as Scope);
  if (Number(row["stepsRun"] ?? 0) >= ir.budgets.maxSteps && !step)
    return {
      kind: "deadletter",
      stepKey,
      nodeId: cursor,
      reason: "budget",
      error: `instance exceeded its budget of ${String(ir.budgets.maxSteps)} steps`,
    };
  if (step?.state === "dead") return { kind: "none", reason: "dead letter: waiting for a human" };

  try {
    if (node.type === "end")
      return {
        kind: "finish",
        status: node.config["outcome"] === "failed" ? "failed" : "completed",
        reason: renderTemplate(asText(node.config["reason"] ?? ""), scope, 300),
      };
    if (
      node.type.startsWith("trigger.") ||
      node.type === "condition" ||
      node.type === "transform"
    ) {
      const r = pure(node, scope);
      return { kind: "complete", stepKey, nodeId: cursor, port: r.port, output: r.output };
    }
    if (node.type === "delay") {
      if (!step) {
        const until =
          typeof node.config["minutes"] === "number"
            ? ctx.now + node.config["minutes"] * 60_000
            : Number(evaluate(node.config["untilExpr"] as Expr, scope).value ?? ctx.now);
        return {
          kind: "defer",
          stepKey,
          nodeId: cursor,
          reason: "delay",
          until: Number.isSafeInteger(until) ? until : ctx.now,
        };
      }
      const until = step.until ?? ctx.now;
      return ctx.now >= until
        ? {
            kind: "complete",
            stepKey,
            nodeId: cursor,
            port: "next",
            output: { waitedUntil: until },
          }
        : { kind: "wait", until, reason: "delay" };
    }
    if (node.type === "approval") {
      if (!step) {
        const preview: Record<string, Value> = {};
        for (const g of node.guards) {
          const gn = ir.nodes[g];
          if (gn) preview[g] = resolveInput(gn, scope);
        }
        return {
          kind: "request-approval",
          stepKey,
          nodeId: cursor,
          prompt: renderTemplate(asText(node.config["prompt"]), scope, 1000),
          preview,
          paramsHash: hashValue(preview),
          expiresAt: ctx.now + Number(node.config["timeoutMinutes"] ?? 240) * 60_000,
        };
      }
      const expires = step.approval?.expiresAt ?? ctx.now;
      if (step.state === "approval")
        return ctx.now >= expires
          ? {
              kind: "complete",
              stepKey,
              nodeId: cursor,
              port: "timeout",
              output: { timedOut: true },
            }
          : { kind: "wait", until: expires, reason: "approval" };
      return { kind: "none", reason: "approval decided" };
    }
    // Effect nodes.
    const input = resolveInput(node, scope);
    const gen = step?.generation ?? 0;
    const key = idempotencyKey(stepKey, gen);
    if (node.sendsOffNode) {
      const approval = node.guardedBy
        .map((a) => steps[`${row.id}:${a}`])
        .filter((s): s is Step => s?.state === "completed" && s.port === "approved")
        .sort((a, b) => b.lastAt - a.lastAt)[0];
      const preview = approval?.approval?.preview as Record<string, Value> | undefined;
      if (!approval || !preview || hashValue(preview[cursor] ?? null) !== hashValue(input))
        return {
          kind: "deadletter",
          stepKey,
          nodeId: cursor,
          reason: "approval-mismatch",
          error: "the inputs differ from what was approved, or no approval was granted",
        };
    }
    if (!step)
      return {
        kind: "execute",
        stepKey,
        nodeId: cursor,
        node,
        attempt: 1,
        input,
        idempotencyKey: key,
        deferred: false,
      };
    switch (step.state) {
      case "running":
        // Started with no result (crash or lost owner): retry only when the connector is idempotent
        // or has no side effect at all (P-WF-6). `pure` effect nodes are read-only lookups.
        if (
          node.idempotency === "natural" ||
          node.idempotency === "keyed" ||
          node.idempotency === "pure"
        ) {
          if (step.attempts >= node.retry.maxAttempts)
            return {
              kind: "deadletter",
              stepKey,
              nodeId: cursor,
              reason: "attempts",
              error: "attempts exhausted after interruptions",
            };
          return {
            kind: "execute",
            stepKey,
            nodeId: cursor,
            node,
            attempt: step.attempts + 1,
            input,
            idempotencyKey: key,
            deferred: false,
          };
        }
        return {
          kind: "deadletter",
          stepKey,
          nodeId: cursor,
          reason: "ambiguous",
          error: "the effect may or may not have happened and the connector is not idempotent",
        };
      case "failed":
        if (step.attempts >= node.retry.maxAttempts)
          return {
            kind: "deadletter",
            stepKey,
            nodeId: cursor,
            reason: "attempts",
            error: step.error ?? "failed",
          };
        if (step.retryAt !== null && ctx.now < step.retryAt)
          return { kind: "wait", until: step.retryAt, reason: "retry backoff" };
        return {
          kind: "execute",
          stepKey,
          nodeId: cursor,
          node,
          attempt: step.attempts + 1,
          input,
          idempotencyKey: key,
          deferred: false,
        };
      case "deferred":
        return {
          kind: "execute",
          stepKey,
          nodeId: cursor,
          node,
          attempt: step.attempts + 1,
          input,
          idempotencyKey: key,
          deferred: true,
        };
      default:
        return { kind: "none", reason: step.state };
    }
  } catch (e) {
    return {
      kind: "deadletter",
      stepKey,
      nodeId: cursor,
      reason: "permanent",
      error: `expression error: ${(e as Error).message}`,
    };
  }
}
