/**
 * Workflow graph schema, version 1 (R1.1). The graph is what the editor edits and what is published to the
 * ledger; the IR (compile.ts) is what runs. Only integers, strings, booleans, null, arrays and objects.
 */
import { z } from "zod";
import { IdentifierSchema } from "@ghostrelay/kernel/core";
import { checkExpr, ExprError, type Expr } from "./expr";

export const GRAPH_SCHEMA_VERSION = 1;
export const MAX_NODES = 100;

const ExprSchema = z.custom<Expr>((v) => {
  try {
    checkExpr(v);
    return true;
  } catch {
    return false;
  }
}, "invalid expression");

const template = (max: number) => z.string().max(max);
const varPath = z
  .string()
  .regex(/^[A-Za-z_][\w-]*(\.[\w-]+)*$/, "expected a variable path like trigger.payload.entityId");
const minutes = (max: number) => z.number().int().min(1).max(max);

export const NODE_CONFIGS = {
  "trigger.manual": z.object({ note: template(300).default("") }).strict(),
  "trigger.event": z
    .object({
      eventType: z.string().regex(/^[a-z][a-z0-9_.]{2,79}$/),
      where: ExprSchema.nullable().default(null),
      startOn: z.enum(["author", "any"]).default("author"),
    })
    .strict(),
  "trigger.schedule": z.object({ everyMinutes: minutes(1440) }).strict(),
  "trigger.threshold": z
    .object({
      severities: z
        .array(z.enum(["warn", "crit", "stale"]))
        .min(1)
        .max(3),
      metric: z.string().max(40).nullable().default(null),
      entityIds: z.array(IdentifierSchema).max(50).nullable().default(null),
      minValue: z.number().int().nullable().default(null),
      startOn: z.enum(["author", "any"]).default("author"),
    })
    .strict(),
  condition: z.object({ expr: ExprSchema }).strict(),
  transform: z
    .object({
      assign: z
        .record(z.string().regex(/^[A-Za-z_]\w{0,39}$/), ExprSchema)
        .refine(
          (r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 20,
          "1–20 assignments",
        ),
    })
    .strict(),
  delay: z
    .object({
      minutes: minutes(10_080).nullable().default(null),
      untilExpr: ExprSchema.nullable().default(null),
    })
    .strict()
    .refine(
      (c) => (c.minutes === null) !== (c.untilExpr === null),
      "set either minutes or untilExpr",
    ),
  end: z
    .object({
      outcome: z.enum(["completed", "failed"]).default("completed"),
      reason: template(300).default(""),
    })
    .strict(),
  task: z
    .object({
      title: template(200).min(1),
      description: template(2000).default(""),
      priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
      assetIdVar: varPath.nullable().default(null),
    })
    .strict(),
  incident: z
    .object({
      title: template(200).min(1),
      severity: z.number().int().min(1).max(5).default(3),
      assetIdVar: varPath.nullable().default(null),
    })
    .strict(),
  notify: z
    .object({
      title: template(200).min(1),
      body: template(2000).default(""),
      level: z.enum(["info", "warning", "critical"]).default("info"),
    })
    .strict(),
  approval: z
    .object({ prompt: template(1000).min(1), timeoutMinutes: minutes(10_080).default(240) })
    .strict(),
  ai: z
    .object({
      prompt: template(4000).min(1),
      locality: z.enum(["edge", "cloud"]).default("edge"),
      maxTokens: z.number().int().min(16).max(4000).default(400),
    })
    .strict(),
  knowledge: z
    .object({
      query: template(300).min(3),
      source: z.enum(["offline", "hub"]).default("offline"),
      collection: z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)
        .nullable()
        .default(null),
      limit: z.number().int().min(1).max(5).default(3),
      requireAnswer: z.boolean().default(false),
    })
    .strict(),
  http: z
    .object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      url: z.url({ protocol: /^https?$/ }).max(500),
      body: ExprSchema.nullable().default(null),
      idempotency: z.enum(["keyed", "none"]).default("keyed"),
      timeoutMs: z.number().int().min(500).max(30_000).default(10_000),
    })
    .strict(),
} as const;
export type NodeType = keyof typeof NODE_CONFIGS;
export const NODE_TYPES = Object.keys(NODE_CONFIGS) as NodeType[];
export type NodeConfig<T extends NodeType> = z.infer<(typeof NODE_CONFIGS)[T]>;

export const RetrySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(10).default(3),
    backoffSeconds: z.number().int().min(1).max(3600).default(5),
  })
  .strict();

export const NodeSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, "node ids are lower-case, e.g. create_task"),
    type: z.enum(NODE_TYPES as [NodeType, ...NodeType[]]),
    label: z.string().min(1).max(80),
    position: z.object({ x: z.number().int(), y: z.number().int() }).strict(),
    config: z.record(z.string(), z.unknown()),
    retry: RetrySchema.optional(),
  })
  .strict();
export type GraphNode = z.infer<typeof NodeSchema>;

export const EdgeSchema = z
  .object({
    id: z.string().min(1).max(100),
    source: z.string(),
    sourcePort: z.string().regex(/^[a-z]+$/),
    target: z.string(),
  })
  .strict();
export type GraphEdge = z.infer<typeof EdgeSchema>;

export const GraphSchema = z
  .object({
    schemaVersion: z.literal(GRAPH_SCHEMA_VERSION),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(1000).default(""),
    nodes: z.array(NodeSchema).min(1).max(MAX_NODES),
    edges: z.array(EdgeSchema).max(MAX_NODES * 3),
    allowedOrigins: z
      .array(z.string().regex(/^https?:\/\/[^/\s]+$/, "origins look like https://api.example.com"))
      .max(20)
      .default([]),
    budgets: z
      .object({ maxSteps: z.number().int().min(1).max(500).default(100) })
      .strict()
      .default({ maxSteps: 100 }),
  })
  .strict();
export type WorkflowGraph = z.infer<typeof GraphSchema>;
export type WorkflowGraphInput = z.input<typeof GraphSchema>;

export function parseConfig<T extends NodeType>(
  type: T,
  config: unknown,
): { ok: true; config: NodeConfig<T> } | { ok: false; error: string } {
  const r = NODE_CONFIGS[type].safeParse(config);
  if (r.success) return { ok: true, config: r.data as NodeConfig<T> };
  return {
    ok: false,
    error: r.error.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`).join("; "),
  };
}

export { ExprError };
