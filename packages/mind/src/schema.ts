/**
 * GhostMind types (ADR 0027). Everything an agent produces is structured and validated here; free text is only
 * ever data. All numbers are safe integers so reports can be signed into the ledger (ADR 0006).
 */
import { z } from "zod";

// ------------------------------------------------------------------ agents

export const AGENTS = [
  "sentinel",
  "archivist",
  "investigator",
  "forecaster",
  "strategist",
  "coordinator",
  "guardian",
] as const;
export type AgentName = (typeof AGENTS)[number];

export const AGENT_INFO: Record<AgentName, { title: string; role: string; usesModel: boolean }> = {
  sentinel: { title: "Sentinel", role: "Anomaly and risk analysis", usesModel: false },
  archivist: { title: "Archivist", role: "Evidence and knowledge retrieval", usesModel: false },
  investigator: { title: "Investigator", role: "Incident reconstruction", usesModel: true },
  forecaster: { title: "Forecaster", role: "Risk estimation", usesModel: false },
  strategist: { title: "Strategist", role: "Recovery planning", usesModel: true },
  coordinator: { title: "Coordinator", role: "Operational task proposals", usesModel: true },
  guardian: { title: "Guardian", role: "Policy and permission validation", usesModel: false },
};

// ------------------------------------------------------------------ source records and references

export const SOURCE_KINDS = [
  "asset",
  "incident",
  "task",
  "alert",
  "telemetry",
  "workflow",
  "policy",
  "evidence",
  "event",
  "knowledge",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** `kind:id`, e.g. `incident:inc-12` or `telemetry:pump-1.vibration@1800000000000-1800003600000`. */
export const RefSchema = z
  .string()
  .max(200)
  .regex(
    /^(asset|incident|task|alert|telemetry|workflow|policy|evidence|event|knowledge):[A-Za-z0-9][A-Za-z0-9_.:@-]{0,180}$/,
    "invalid source reference",
  );
export type Ref = z.infer<typeof RefSchema>;

export const refOf = (kind: SourceKind, id: string): Ref => `${kind}:${id}`;

export type Scalar = string | number | boolean | null;

/**
 * A record returned by a tool. Created only by deterministic tool code, never by a model. `untrusted` marks
 * human- or device-authored text that may contain instructions (prompt injection); `flags` lists heuristics that
 * matched. `verification` is set for evidence and events (TrustVault re-verification result).
 */
export interface SourceRecord {
  ref: Ref;
  kind: SourceKind;
  title: string;
  fields: Record<string, Scalar>;
  untrusted: boolean;
  simulated: boolean;
  flags: string[];
  verification?: "verified" | "invalid" | "unverified" | "missing" | undefined;
}

// ------------------------------------------------------------------ findings

export const FINDING_KINDS = [
  "observation",
  "hypothesis",
  "recommendation",
  "uncertainty",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
export const CONFIDENCE = ["low", "medium", "high"] as const;

/** What a model may claim. Validated, then checked against the run's sources before acceptance. */
export const ClaimSchema = z
  .object({
    kind: z.enum(FINDING_KINDS),
    statement: z.string().min(1).max(600),
    refs: z.array(RefSchema).max(10),
    confidence: z.enum(CONFIDENCE).optional(),
  })
  .strict();
export type Claim = z.infer<typeof ClaimSchema>;

export interface Finding {
  id: string;
  agent: AgentName;
  kind: FindingKind;
  statement: string;
  refs: Ref[];
  confidence: (typeof CONFIDENCE)[number] | null;
  /** `rule`: deterministic code, `model`: validated model output. */
  origin: "rule" | "model";
}

export interface RejectedClaim {
  agent: AgentName;
  kind: string;
  statement: string;
  reason: string;
}

// ------------------------------------------------------------------ actions and proposals

export const PRIORITIES = ["low", "normal", "high", "critical"] as const;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const text = (max: number) => z.string().min(1).max(max);

/** The only actions an agent may propose. Anything else fails schema validation. All are approval-gated (T2). */
export const ActionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create_work_order"),
      assetId: id,
      title: text(120),
      description: text(1000),
      priority: z.enum(PRIORITIES),
    })
    .strict(),
  z
    .object({
      kind: z.literal("create_task"),
      assetId: id.nullable(),
      title: text(120),
      priority: z.enum(PRIORITIES),
    })
    .strict(),
  z.object({ kind: z.literal("add_incident_note"), incidentId: id, text: text(1000) }).strict(),
  z
    .object({
      kind: z.literal("declare_incident"),
      assetId: id,
      title: text(120),
      severity: z.number().int().min(1).max(5),
    })
    .strict(),
]);
export type Action = z.infer<typeof ActionSchema>;
export const ACTION_KINDS = [
  "create_work_order",
  "create_task",
  "add_incident_note",
  "declare_incident",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export interface GuardianVerdict {
  verdict: "allow" | "deny";
  reasons: string[];
}

export interface Proposal {
  proposalId: string;
  agent: AgentName;
  origin: "rule" | "model";
  action: Action;
  paramsHash: string;
  rationale: string;
  refs: Ref[];
  /** Untrusted sources that were in the model context when the proposal was written. */
  taint: Ref[];
  guardian: GuardianVerdict;
}

// ------------------------------------------------------------------ budgets, policy, requests

export const BudgetSchema = z
  .object({
    maxSteps: z.number().int().min(1).max(30),
    maxModelCalls: z.number().int().min(0).max(60),
    maxTokens: z.number().int().min(0).max(400_000),
    maxToolCalls: z.number().int().min(0).max(120),
    maxElapsedMs: z.number().int().min(1000).max(1_800_000),
  })
  .strict();
export type Budget = z.infer<typeof BudgetSchema>;

export const DEFAULT_BUDGET: Budget = {
  maxSteps: 12,
  maxModelCalls: 14,
  maxTokens: 60_000,
  maxToolCalls: 40,
  maxElapsedMs: 300_000,
};

export function capBudget(requested: Budget, cap: Budget): Budget {
  return {
    maxSteps: Math.min(requested.maxSteps, cap.maxSteps),
    maxModelCalls: Math.min(requested.maxModelCalls, cap.maxModelCalls),
    maxTokens: Math.min(requested.maxTokens, cap.maxTokens),
    maxToolCalls: Math.min(requested.maxToolCalls, cap.maxToolCalls),
    maxElapsedMs: Math.min(requested.maxElapsedMs, cap.maxElapsedMs),
  };
}

export interface Usage {
  steps: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  /** True if any token count was estimated because a provider did not report usage. */
  tokensEstimated: boolean;
  toolCalls: number;
  elapsedMs: number;
}

export const ZERO_USAGE: Usage = {
  steps: 0,
  modelCalls: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensEstimated: false,
  toolCalls: 0,
  elapsedMs: 0,
};

/** Workspace policy for GhostMind, set by owners or admins (`mind.policy.set`). */
export const PolicySchema = z
  .object({
    /**
     * Sending run context to cloud providers transfers operational data off this node (AGENTS.md rule 14). It is
     * off unless a human manager turns it on; the signed policy event is the recorded approval.
     */
    allowCloud: z.boolean(),
    allowEdge: z.boolean(),
    allowedActions: z.array(z.enum(ACTION_KINDS)).max(ACTION_KINDS.length),
    maxBudget: BudgetSchema,
    /** If true, the person who approves a proposal must differ from the person who requested the run. */
    requireDistinctApprover: z.boolean(),
  })
  .strict();
export type Policy = z.infer<typeof PolicySchema>;

export const DEFAULT_POLICY: Policy = {
  allowCloud: false,
  allowEdge: true,
  allowedActions: ["create_work_order", "create_task", "add_incident_note"],
  maxBudget: {
    maxSteps: 20,
    maxModelCalls: 30,
    maxTokens: 200_000,
    maxToolCalls: 80,
    maxElapsedMs: 900_000,
  },
  requireDistinctApprover: false,
};

export const RunRequestSchema = z
  .object({
    question: text(500),
    assetId: id.nullable(),
    incidentId: id.nullable(),
    budget: BudgetSchema,
  })
  .strict();
export type RunRequest = z.infer<typeof RunRequestSchema>;

export const RUN_STATUSES = [
  "running",
  "awaiting-approval",
  "completed",
  "budget-exhausted",
  "failed",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface ProviderAttempt {
  provider: string;
  kind: "local" | "edge" | "cloud";
  outcome:
    "ok" | "unavailable" | "http-error" | "timeout" | "malformed" | "blocked" | "invalid-output";
  ms: number;
  detail: string;
}

export interface ToolCallLog {
  agent: AgentName;
  tool: string;
  argsHash: string;
  allowed: boolean;
  reason: string;
  refs: number;
  ms: number;
}

export interface StepTrace {
  node: AgentName | "report" | "approval" | "finish";
  status: "ok" | "degraded" | "failed" | "skipped";
  elapsedMs: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  attempts: ProviderAttempt[];
  tools: ToolCallLog[];
  findings: number;
  rejected: number;
  note: string;
}

export interface TimelineEntry {
  at: number | null;
  text: string;
  refs: Ref[];
}

export interface PlanStep {
  step: number;
  text: string;
  refs: Ref[];
}

export interface RiskEstimate {
  score: number;
  level: "low" | "moderate" | "high" | "critical";
  /** Projected time until a critical threshold is crossed, if a trend supports it. */
  horizonMs: number | null;
  method: string;
  refs: Ref[];
}
