/**
 * Validator and compiler (R1.2, R2). The IR is the executable form: normalized configs (defaults applied),
 * successors per port, locality, risk, idempotency, retry policy, approval guards, topological order, and a
 * SHA-256 hash over its canonical JSON (RFC 8785 via the kernel codec).
 */
import {
  asText,
  canonicalJson,
  sha256Hex,
  utf8,
  type CanonicalValue,
} from "@ghostrelay/kernel/core";
import { CATALOG, isTrigger, type Idempotency, type Locality, type Risk } from "./catalog";
import { checkExpr, templateRefs, type Expr } from "./expr";
import {
  GraphSchema,
  NODE_CONFIGS,
  type GraphNode,
  type NodeType,
  type WorkflowGraph,
} from "./schema";

export const IR_VERSION = 1;
export const MAX_GRAPH_BYTES = 40 * 1024;

export interface Issue {
  nodeId: string | null;
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface IrNode {
  id: string;
  type: NodeType;
  label: string;
  config: Record<string, CanonicalValue>;
  next: Record<string, string | null>;
  locality: Locality;
  risk: Risk;
  idempotency: Idempotency;
  effect: boolean;
  sendsOffNode: boolean;
  retry: { maxAttempts: number; backoffSeconds: number };
  /** Approval nodes whose approved branch reaches this node without passing another approval. */
  guardedBy: string[];
  /** For approval nodes: effect nodes whose inputs this approval binds. */
  guards: string[];
}

export interface WorkflowIR {
  irVersion: number;
  name: string;
  trigger: string;
  order: string[];
  nodes: Record<string, IrNode>;
  allowedOrigins: string[];
  budgets: { maxSteps: number };
  hash: string;
}

export type CompileResult =
  | { ok: true; ir: WorkflowIR; graph: WorkflowGraph; issues: Issue[] }
  | { ok: false; issues: Issue[]; graph: WorkflowGraph | null };

const ROOTS = new Set(["trigger", "vars", "nodes", "instance"]);

function refsOf(
  type: NodeType,
  config: Record<string, unknown>,
): { exprRefs: string[]; templateRefs: string[]; varPaths: string[] } {
  const exprRefs: string[] = [];
  const tRefs: string[] = [];
  const varPaths: string[] = [];
  const expr = (e: unknown) => {
    if (e !== null && e !== undefined) checkExpr(e, 0, exprRefs);
  };
  switch (type) {
    case "trigger.event":
      // `where` sees the candidate event as `event`; it is checked separately.
      break;
    case "condition":
      expr(config["expr"]);
      break;
    case "transform":
      for (const e of Object.values(
        (config["assign"] as Record<string, unknown> | undefined) ?? {},
      ))
        expr(e);
      break;
    case "delay":
      expr(config["untilExpr"]);
      break;
    case "http":
      expr(config["body"]);
      break;
    case "task":
    case "incident":
    case "notify":
    case "approval":
    case "ai":
    case "knowledge":
      for (const k of ["title", "description", "body", "prompt", "query"])
        if (typeof config[k] === "string") tRefs.push(...templateRefs(config[k]));
      if (typeof config["assetIdVar"] === "string") varPaths.push(config["assetIdVar"]);
      break;
    default:
      break;
  }
  return { exprRefs, templateRefs: tRefs, varPaths };
}

/** Cycle detection by DFS with colors; returns one cycle (node ids) or null. */
export function findCycle(
  nodes: readonly string[],
  succ: (n: string) => readonly string[],
): string[] | null {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (n: string): string[] | null => {
    color.set(n, 1);
    stack.push(n);
    for (const m of succ(n)) {
      const c = color.get(m) ?? 0;
      if (c === 1) return [...stack.slice(stack.indexOf(m)), m];
      if (c === 0) {
        const found = visit(m);
        if (found) return found;
      }
    }
    stack.pop();
    color.set(n, 2);
    return null;
  };
  for (const n of nodes) {
    if ((color.get(n) ?? 0) === 0) {
      const found = visit(n);
      if (found) return found;
    }
  }
  return null;
}

export function compile(input: unknown): CompileResult {
  const issues: Issue[] = [];
  const err = (nodeId: string | null, code: string, message: string) =>
    issues.push({ nodeId, severity: "error", code, message });
  const warn = (nodeId: string | null, code: string, message: string) =>
    issues.push({ nodeId, severity: "warning", code, message });

  const parsed = GraphSchema.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      const path = i.path;
      const nodeIndex = path[0] === "nodes" && typeof path[1] === "number" ? path[1] : null;
      const nodeId =
        nodeIndex !== null
          ? ((input as { nodes?: { id?: string }[] }).nodes?.[nodeIndex]?.id ?? null)
          : null;
      err(nodeId ?? null, "schema", `${path.join(".") || "graph"}: ${i.message}`);
    }
    return { ok: false, issues, graph: null };
  }
  const graph = parsed.data;
  const byId = new Map<string, GraphNode>();
  for (const n of graph.nodes) {
    if (byId.has(n.id)) err(n.id, "duplicate-id", `duplicate node id ${n.id}`);
    byId.set(n.id, n);
  }
  const configs = new Map<string, Record<string, CanonicalValue>>();
  for (const n of graph.nodes) {
    const r = NODE_CONFIGS[n.type].safeParse(n.config);
    if (!r.success) {
      for (const i of r.error.issues)
        err(n.id, "config", `${i.path.join(".") || "config"}: ${i.message}`);
      continue;
    }
    configs.set(n.id, r.data);
  }

  const triggers = graph.nodes.filter((n) => isTrigger(n.type));
  if (triggers.length === 0) err(null, "no-trigger", "a workflow needs exactly one trigger");
  for (const t of triggers.slice(1)) err(t.id, "extra-trigger", "only one trigger per workflow");

  const next = new Map<string, Record<string, string | null>>();
  for (const n of graph.nodes)
    next.set(n.id, Object.fromEntries(CATALOG[n.type].ports.map((p) => [p, null])));
  const edgeIds = new Set<string>();
  for (const e of graph.edges) {
    if (edgeIds.has(e.id)) err(null, "duplicate-edge", `duplicate edge id ${e.id}`);
    edgeIds.add(e.id);
    const src = byId.get(e.source);
    const dst = byId.get(e.target);
    if (!src || !dst) {
      err(
        src ? e.source : null,
        "dangling-edge",
        `edge ${e.id} connects missing node ${!src ? e.source : e.target}`,
      );
      continue;
    }
    const ports = next.get(src.id) ?? {};
    if (!(e.sourcePort in ports)) {
      err(src.id, "bad-port", `${CATALOG[src.type].label} has no port "${e.sourcePort}"`);
      continue;
    }
    if (ports[e.sourcePort] !== null)
      err(src.id, "port-taken", `port "${e.sourcePort}" is connected twice`);
    ports[e.sourcePort] = dst.id;
    if (isTrigger(dst.type))
      err(dst.id, "trigger-incoming", "a trigger cannot have incoming edges");
  }
  const succ = (id: string) =>
    Object.values(next.get(id) ?? {}).filter((x): x is string => x !== null);

  const cycle = findCycle(
    graph.nodes.map((n) => n.id),
    succ,
  );
  if (cycle)
    err(
      cycle[0] ?? null,
      "cycle",
      `cycle: ${cycle.join(" → ")}. Workflows are acyclic; use retries for repetition`,
    );

  const trigger = triggers[0];
  const reachable = new Set<string>();
  if (trigger) {
    const queue = [trigger.id];
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      if (reachable.has(n)) continue;
      reachable.add(n);
      queue.push(...succ(n));
    }
    for (const n of graph.nodes)
      if (!reachable.has(n.id))
        err(n.id, "unreachable", `${n.label} is not reachable from the trigger`);
  }
  for (const n of graph.nodes) {
    const ports = next.get(n.id) ?? {};
    if (n.type === "condition" && ports["true"] === null && ports["false"] === null)
      err(n.id, "no-branch", "connect at least one branch");
    for (const [p, t] of Object.entries(ports))
      if (t === null && n.type !== "end" && !(n.type === "approval" && p !== "approved"))
        warn(n.id, "open-port", `port "${p}" is not connected: the instance ends there`);
  }

  // Ancestors (for variable references) when the graph is acyclic.
  const ancestors = new Map<string, Set<string>>();
  if (!cycle) {
    const preds = new Map<string, string[]>();
    for (const n of graph.nodes)
      for (const s of succ(n.id)) preds.set(s, [...(preds.get(s) ?? []), n.id]);
    const anc = (id: string): Set<string> => {
      const known = ancestors.get(id);
      if (known) return known;
      const out = new Set<string>();
      for (const p of preds.get(id) ?? []) {
        out.add(p);
        for (const a of anc(p)) out.add(a);
      }
      ancestors.set(id, out);
      return out;
    };
    for (const n of graph.nodes) anc(n.id);
  }

  for (const n of graph.nodes) {
    const c = configs.get(n.id);
    if (!c) continue;
    if (n.type === "trigger.event" && c["where"] !== null && c["where"] !== undefined) {
      try {
        for (const r of checkExpr(c["where"]))
          if (r.split(".")[0] !== "event")
            err(n.id, "bad-ref", `the trigger condition can only read event.*, got ${r}`);
      } catch (e) {
        err(n.id, "expr", (e as Error).message);
      }
    }
    let refs: ReturnType<typeof refsOf>;
    try {
      refs = refsOf(n.type, c);
    } catch (e) {
      err(n.id, "expr", (e as Error).message);
      continue;
    }
    const anc = ancestors.get(n.id) ?? new Set<string>();
    for (const r of [...refs.exprRefs, ...refs.templateRefs, ...refs.varPaths]) {
      const [root, second] = r.split(".");
      if (!root || !ROOTS.has(root)) {
        err(
          n.id,
          "bad-ref",
          `unknown variable ${r}: use trigger.*, vars.*, nodes.<id>.* or instance.*`,
        );
        continue;
      }
      if (root === "nodes" && second && !anc.has(second))
        err(n.id, "bad-ref", `${r}: node ${second} does not run before this node`);
      if (root === "vars" && second) {
        const assigned = [...anc].some((a) => {
          const ac = configs.get(a);
          return (
            byId.get(a)?.type === "transform" &&
            ac &&
            Object.hasOwn((ac["assign"] as Record<string, unknown> | undefined) ?? {}, second)
          );
        });
        if (!assigned)
          warn(
            n.id,
            "unassigned-var",
            `vars.${second} is not assigned by an earlier transform (reads null)`,
          );
      }
    }
    if (n.type === "http") {
      const origin = (() => {
        try {
          return new URL(asText(c["url"])).origin;
        } catch {
          return "";
        }
      })();
      if (!graph.allowedOrigins.includes(origin))
        err(n.id, "origin", `${origin || "the URL"} is not in the workflow's allowed origins`);
    }
  }

  // Approval dominance (R2.2): walk from the trigger, passing approvals only through their non-approved ports.
  if (trigger && !cycle) {
    const seen = new Set<string>();
    const queue = [trigger.id];
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      if (seen.has(n)) continue;
      seen.add(n);
      const node = byId.get(n);
      if (!node) continue;
      if (CATALOG[node.type].sendsOffNode(configs.get(n) ?? {}))
        err(
          n,
          "unguarded",
          `${node.label} sends data off this node: every path to it must pass an approval (approved branch)`,
        );
      const ports = next.get(n) ?? {};
      for (const [p, t] of Object.entries(ports))
        if (t && !(node.type === "approval" && p === "approved")) queue.push(t);
    }
  }
  const guardedBy = new Map<string, string[]>();
  const guards = new Map<string, string[]>();
  for (const a of graph.nodes.filter((n) => n.type === "approval")) {
    const start = next.get(a.id)?.["approved"];
    const seen = new Set<string>();
    const queue = start ? [start] : [];
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      if (seen.has(n)) continue;
      seen.add(n);
      const node = byId.get(n);
      if (!node || node.type === "approval") continue;
      // Approvals bind the inputs of the actions that need them (data leaving the node). Local actions after an
      // approval may depend on outputs produced later, so binding them would always mismatch.
      if (CATALOG[node.type].sendsOffNode(configs.get(n) ?? {})) {
        guardedBy.set(n, [...(guardedBy.get(n) ?? []), a.id]);
        guards.set(a.id, [...(guards.get(a.id) ?? []), n]);
      }
      queue.push(...succ(n));
    }
  }

  try {
    const size = utf8(canonicalJson(graph as unknown as CanonicalValue)).byteLength;
    if (size > MAX_GRAPH_BYTES)
      err(
        null,
        "too-large",
        `graph is ${String(size)} bytes; the limit is ${String(MAX_GRAPH_BYTES)}`,
      );
  } catch (e) {
    // Signed data holds no floats (invariant 7): a graph with one cannot be published.
    err(null, "not-canonical", (e as Error).message);
  }

  // Topological order (Kahn), stable by graph order.
  const order: string[] = [];
  if (!cycle) {
    const indeg = new Map(graph.nodes.map((n) => [n.id, 0]));
    for (const n of graph.nodes) for (const s of succ(n.id)) indeg.set(s, (indeg.get(s) ?? 0) + 1);
    const ready = graph.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
    for (let n = ready.shift(); n !== undefined; n = ready.shift()) {
      order.push(n);
      for (const s of succ(n)) {
        indeg.set(s, (indeg.get(s) ?? 0) - 1);
        if (indeg.get(s) === 0) ready.push(s);
      }
    }
  }

  if (issues.some((i) => i.severity === "error") || !trigger) return { ok: false, issues, graph };

  const nodes: Record<string, IrNode> = {};
  for (const n of graph.nodes) {
    const c = configs.get(n.id) ?? {};
    const info = CATALOG[n.type];
    nodes[n.id] = {
      id: n.id,
      type: n.type,
      label: n.label,
      config: c,
      next: next.get(n.id) ?? {},
      locality: info.locality(c),
      risk: info.risk(c),
      idempotency: info.idempotency(c),
      effect: info.effect,
      sendsOffNode: info.sendsOffNode(c),
      retry: {
        maxAttempts: n.retry?.maxAttempts ?? 3,
        backoffSeconds: n.retry?.backoffSeconds ?? 5,
      },
      guardedBy: (guardedBy.get(n.id) ?? []).sort(),
      guards: (guards.get(n.id) ?? []).sort(),
    };
  }
  const body = {
    irVersion: IR_VERSION,
    name: graph.name,
    trigger: trigger.id,
    order,
    nodes,
    allowedOrigins: [...graph.allowedOrigins].sort(),
    budgets: graph.budgets,
  };
  const hash = sha256Hex(utf8(canonicalJson(body as unknown as CanonicalValue)));
  return { ok: true, ir: { ...body, hash }, graph, issues };
}

/** Successor of a node for a port (null: the instance ends there). */
export function successor(ir: WorkflowIR, nodeId: string, port: string): string | null {
  return ir.nodes[nodeId]?.next[port] ?? null;
}

export type { Expr };
