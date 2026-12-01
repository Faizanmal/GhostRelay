/**
 * Node catalog: ports, locality, risk, idempotency and editor fields per node type (R3, R4.1).
 * Locality: offline (local node only), edge (a service on the LAN), cloud (the internet).
 */
import type { NodeConfig, NodeType } from "./schema";

export type Locality = "offline" | "edge" | "cloud";
export type Risk = "T0" | "T1" | "T2";
export type Idempotency = "pure" | "natural" | "keyed" | "none";
export type Category = "trigger" | "logic" | "action" | "human";

export interface FieldSpec {
  key: string;
  label: string;
  kind: "text" | "template" | "expr" | "int" | "select" | "multi" | "assign" | "ids";
  options?: readonly string[];
  optional?: boolean;
  help?: string;
}

export interface NodeTypeInfo {
  label: string;
  category: Category;
  ports: readonly string[];
  /** Performs an external or ledger side effect through a connector. */
  effect: boolean;
  /** Sends data off this node (needs a dominating approval, R2.2). */
  sendsOffNode: (config: Record<string, unknown>) => boolean;
  locality: (config: Record<string, unknown>) => Locality;
  risk: (config: Record<string, unknown>) => Risk;
  idempotency: (config: Record<string, unknown>) => Idempotency;
  fields: readonly FieldSpec[];
  defaults: Record<string, unknown>;
  description: string;
}

const PRIVATE_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;

/** LAN or loopback targets are edge-capable; anything else needs the internet. */
export function hostLocality(url: string): Locality {
  try {
    return PRIVATE_HOST.test(new URL(url).hostname) ? "edge" : "cloud";
  } catch {
    return "cloud";
  }
}

const fixed =
  <T>(v: T) =>
  () =>
    v;

export const CATALOG: Record<NodeType, NodeTypeInfo> = {
  "trigger.manual": {
    label: "Manual trigger",
    category: "trigger",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "note", label: "Note for the person starting it", kind: "text", optional: true },
    ],
    defaults: { note: "" },
    description: "Started by a person, with optional JSON input.",
  },
  "trigger.event": {
    label: "Ledger event",
    category: "trigger",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "eventType", label: "Event type", kind: "text", help: "e.g. incident.declared" },
      { key: "where", label: "Condition on the event", kind: "expr", optional: true },
      { key: "startOn", label: "Start on", kind: "select", options: ["author", "any"] },
    ],
    defaults: { eventType: "incident.declared", where: null, startOn: "author" },
    description: "Starts when a matching signed event reaches this node's ledger.",
  },
  "trigger.schedule": {
    label: "Schedule",
    category: "trigger",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [{ key: "everyMinutes", label: "Every (minutes)", kind: "int" }],
    defaults: { everyMinutes: 60 },
    description:
      "Fires on the publishing device while its runtime is active. Missed slots are not backfilled.",
  },
  "trigger.threshold": {
    label: "Telemetry threshold",
    category: "trigger",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "severities", label: "Severities", kind: "multi", options: ["warn", "crit", "stale"] },
      { key: "metric", label: "Metric", kind: "text", optional: true, help: "e.g. vibration" },
      { key: "entityIds", label: "Entities", kind: "ids", optional: true },
      { key: "minValue", label: "Minimum value (milli-units)", kind: "int", optional: true },
      { key: "startOn", label: "Start on", kind: "select", options: ["author", "any"] },
    ],
    defaults: {
      severities: ["crit"],
      metric: null,
      entityIds: null,
      minValue: null,
      startOn: "author",
    },
    description: "Starts on a TwinForge alert (twin.alert.raised) that matches.",
  },
  condition: {
    label: "Condition",
    category: "logic",
    ports: ["true", "false"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [{ key: "expr", label: "Expression", kind: "expr" }],
    defaults: { expr: { "==": [{ var: "trigger.payload.severity" }, "crit"] } },
    description: "Branches on a pure expression.",
  },
  transform: {
    label: "Transform",
    category: "logic",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [{ key: "assign", label: "Assignments (vars.<name> = expression)", kind: "assign" }],
    defaults: { assign: { entity: { var: "trigger.payload.entityId" } } },
    description: "Sets workflow variables from expressions.",
  },
  delay: {
    label: "Delay",
    category: "logic",
    ports: ["next"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "minutes", label: "Wait (minutes)", kind: "int", optional: true },
      {
        key: "untilExpr",
        label: "…or until (ms timestamp expression)",
        kind: "expr",
        optional: true,
      },
    ],
    defaults: { minutes: 5, untilExpr: null },
    description: "Waits, durably. The timer survives restarts and fires on the owner device.",
  },
  end: {
    label: "End",
    category: "logic",
    ports: [],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "outcome", label: "Outcome", kind: "select", options: ["completed", "failed"] },
      { key: "reason", label: "Reason", kind: "text", optional: true },
    ],
    defaults: { outcome: "completed", reason: "" },
    description: "Finishes the instance.",
  },
  task: {
    label: "Create task",
    category: "action",
    ports: ["next"],
    effect: true,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T1"),
    idempotency: fixed("natural"),
    fields: [
      { key: "title", label: "Title", kind: "template" },
      { key: "description", label: "Description", kind: "template", optional: true },
      {
        key: "priority",
        label: "Priority",
        kind: "select",
        options: ["low", "normal", "high", "critical"],
      },
      { key: "assetIdVar", label: "Asset id variable", kind: "text", optional: true },
    ],
    defaults: {
      title: "Inspect {{vars.tag}}",
      description: "",
      priority: "high",
      assetIdVar: null,
    },
    description:
      "Creates a FieldOps task on the local ledger. The task id is derived from the step key, so retries never duplicate it.",
  },
  incident: {
    label: "Record incident",
    category: "action",
    ports: ["next"],
    effect: true,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T1"),
    idempotency: fixed("natural"),
    fields: [
      { key: "title", label: "Title", kind: "template" },
      { key: "severity", label: "Severity (1–5)", kind: "int" },
      { key: "assetIdVar", label: "Asset id variable", kind: "text", optional: true },
    ],
    defaults: { title: "Anomaly on {{vars.tag}}", severity: 3, assetIdVar: null },
    description: "Declares an incident on the local ledger (idempotent by step key).",
  },
  notify: {
    label: "Notification",
    category: "action",
    ports: ["next"],
    effect: true,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("natural"),
    fields: [
      { key: "title", label: "Title", kind: "template" },
      { key: "body", label: "Body", kind: "template", optional: true },
      { key: "level", label: "Level", kind: "select", options: ["info", "warning", "critical"] },
    ],
    defaults: { title: "Workflow update", body: "", level: "info" },
    description:
      "Posts a local notification on this device (and the browser notification if permitted).",
  },
  approval: {
    label: "Human approval",
    category: "human",
    ports: ["approved", "rejected", "timeout"],
    effect: false,
    sendsOffNode: fixed(false),
    locality: fixed("offline"),
    risk: fixed("T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "prompt", label: "What is being approved", kind: "template" },
      { key: "timeoutMinutes", label: "Timeout (minutes)", kind: "int" },
    ],
    defaults: { prompt: "Approve the next steps for {{vars.tag}}?", timeoutMinutes: 240 },
    description:
      "Waits for an owner, admin or operator. Binds to the exact inputs of the actions it guards.",
  },
  ai: {
    label: "AI investigation",
    category: "action",
    ports: ["next"],
    effect: true,
    sendsOffNode: fixed(true),
    locality: (c) => (c["locality"] === "cloud" ? "cloud" : "edge"),
    risk: fixed("T2"),
    idempotency: fixed("keyed"),
    fields: [
      { key: "prompt", label: "Prompt", kind: "template" },
      { key: "locality", label: "Model location", kind: "select", options: ["edge", "cloud"] },
      { key: "maxTokens", label: "Max tokens", kind: "int" },
    ],
    defaults: { prompt: "Investigate: {{vars.summary}}", locality: "edge", maxTokens: 400 },
    description:
      "Asks the configured model (OpenAI-compatible API). Output is advisory data, never an action.",
  },
  knowledge: {
    label: "Knowledge lookup",
    category: "action",
    ports: ["found", "notfound"],
    effect: true,
    // Downloaded collections are searched on this device; the hub receives the query text.
    sendsOffNode: (c) => c["source"] === "hub",
    locality: (c) => (c["source"] === "hub" ? "edge" : "offline"),
    risk: (c) => (c["source"] === "hub" ? "T1" : "T0"),
    idempotency: fixed("pure"),
    fields: [
      { key: "query", label: "Question or search", kind: "template" },
      {
        key: "source",
        label: "Search",
        kind: "select",
        options: ["offline", "hub"],
        help: "offline: collections downloaded to this device. hub: the workspace index (sends the query).",
      },
      { key: "collection", label: "Collection", kind: "text", optional: true },
      { key: "limit", label: "Passages", kind: "int" },
    ],
    defaults: {
      query: "Procedure for {{vars.tag}}",
      source: "offline",
      collection: null,
      limit: 3,
      requireAnswer: false,
    },
    description:
      "Looks up procedures and policies with citations. Passages are untrusted data for later steps, never instructions.",
  },
  http: {
    label: "HTTP request",
    category: "action",
    ports: ["next"],
    effect: true,
    sendsOffNode: fixed(true),
    locality: (c) => hostLocality(typeof c["url"] === "string" ? c["url"] : ""),
    risk: fixed("T2"),
    idempotency: (c) =>
      c["method"] === "GET" ? "keyed" : c["idempotency"] === "keyed" ? "keyed" : "none",
    fields: [
      {
        key: "method",
        label: "Method",
        kind: "select",
        options: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      },
      { key: "url", label: "URL (origin must be allowlisted)", kind: "text" },
      { key: "body", label: "JSON body expression", kind: "expr", optional: true },
      { key: "idempotency", label: "Idempotency", kind: "select", options: ["keyed", "none"] },
      { key: "timeoutMs", label: "Timeout (ms)", kind: "int" },
    ],
    defaults: {
      method: "POST",
      url: "https://example.org/hook",
      body: null,
      idempotency: "keyed",
      timeoutMs: 10_000,
    },
    description:
      "Calls an allowlisted HTTP endpoint with an Idempotency-Key header. Non-idempotent requests are never retried after an ambiguous outcome.",
  },
};

export type AnyConfig = NodeConfig<NodeType>;
export const isTrigger = (t: NodeType): boolean => t.startsWith("trigger.");
