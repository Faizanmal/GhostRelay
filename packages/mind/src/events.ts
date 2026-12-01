/**
 * GhostMind ledger events (docs/api/events-catalog.md § GhostMind v1, ADR 0027).
 *
 * Authorization is the kernel's AuthCausal over these role lists, not model output:
 *  - Agent devices (role `agent`, exclusive) may only record runs, steps, reports and proposals.
 *  - Only people may request runs, decide proposals and record execution. `agent` is never in those lists, so a
 *    decision signed by an agent device is INVALID on every replica.
 *  - Only owners and admins may change the GhostMind policy (including enabling cloud providers).
 */
import { IdentifierSchema, type EventDefinition, type Role } from "@ghostrelay/kernel/core";
import { z } from "zod";
import {
  ACTION_KINDS,
  ActionSchema,
  AGENTS,
  BudgetSchema,
  CONFIDENCE,
  FINDING_KINDS,
  PolicySchema,
  RUN_STATUSES,
  RunRequestSchema,
} from "./schema";

const AGENT: readonly Role[] = ["agent"];
const MANAGERS: readonly Role[] = ["owner", "admin"];
const DECIDERS: readonly Role[] = ["owner", "admin", "operator"];
const REQUESTERS: readonly Role[] = ["owner", "admin", "operator", "field"];

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ref = z.string().min(3).max(200);
const refs = z.array(ref).max(10);
const shortText = (max: number) => z.string().max(max);
const int = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const NODES = [...AGENTS, "report", "approval", "finish"] as const;

const Attempt = z
  .object({
    provider: shortText(40),
    kind: z.enum(["local", "edge", "cloud"]),
    outcome: z.enum([
      "ok",
      "unavailable",
      "http-error",
      "timeout",
      "malformed",
      "blocked",
      "invalid-output",
    ]),
    ms: int,
    detail: shortText(200),
  })
  .strict();

const ToolLog = z
  .object({
    agent: z.enum(AGENTS),
    tool: shortText(40),
    argsHash: hex64,
    allowed: z.boolean(),
    reason: shortText(200),
    refs: int,
    ms: int,
  })
  .strict();

const FindingPayload = z
  .object({
    id: shortText(40),
    agent: z.enum(AGENTS),
    kind: z.enum(FINDING_KINDS),
    statement: shortText(600),
    refs,
    confidence: z.enum(CONFIDENCE).nullable(),
    origin: z.enum(["rule", "model"]),
  })
  .strict();

const def = (d: EventDefinition) => d;

export const MIND_EVENTS: EventDefinition[] = [
  def({
    type: "mind.policy.set",
    aggregate: "mind_policy",
    current: 1,
    schemas: { 1: PolicySchema.extend({ note: shortText(300) }).strict() },
    roles: MANAGERS,
  }),
  def({
    type: "mind.run.requested",
    aggregate: "mind_run",
    current: 1,
    schemas: { 1: RunRequestSchema },
    roles: REQUESTERS,
  }),
  def({
    type: "mind.run.started",
    aggregate: "mind_run",
    current: 1,
    schemas: {
      1: z
        .object({
          graphVersion: int,
          promptHash: hex64,
          toolRegistryHash: hex64,
          providers: z
            .array(
              z
                .object({
                  id: shortText(40),
                  kind: z.enum(["local", "edge", "cloud"]),
                  api: z.enum(["openai", "anthropic"]),
                  model: shortText(120),
                  host: shortText(200),
                })
                .strict(),
            )
            .max(8),
          budget: BudgetSchema,
          policyEvent: hex64.nullable(),
          resumed: z.boolean(),
        })
        .strict(),
    },
    roles: AGENT,
  }),
  def({
    type: "mind.step.recorded",
    aggregate: "mind_run",
    current: 1,
    schemas: {
      1: z
        .object({
          node: z.enum(NODES),
          attempt: z.number().int().min(1).max(100),
          status: z.enum(["ok", "degraded", "failed", "skipped"]),
          elapsedMs: int,
          modelCalls: int,
          tokensIn: int,
          tokensOut: int,
          attempts: z.array(Attempt).max(12),
          tools: z.array(ToolLog).max(24),
          findings: int,
          rejected: int,
          note: shortText(300),
        })
        .strict(),
    },
    roles: AGENT,
  }),
  def({
    type: "mind.run.reported",
    aggregate: "mind_run",
    current: 1,
    schemas: {
      1: z
        .object({
          status: z.enum(RUN_STATUSES),
          reason: shortText(300),
          degraded: z.boolean(),
          findings: z.array(FindingPayload).max(40),
          rejected: z
            .array(
              z
                .object({
                  agent: z.enum(AGENTS),
                  kind: shortText(20),
                  statement: shortText(200),
                  reason: shortText(200),
                })
                .strict(),
            )
            .max(40),
          sources: z
            .array(
              z
                .object({
                  ref,
                  title: shortText(120),
                  simulated: z.boolean(),
                  untrusted: z.boolean(),
                  verification: z.enum(["verified", "invalid", "unverified", "missing"]).nullable(),
                  flags: z.array(shortText(60)).max(8),
                })
                .strict(),
            )
            .max(80),
          timeline: z
            .array(z.object({ at: int.nullable(), text: shortText(200), refs }).strict())
            .max(30),
          plan: z.array(z.object({ step: int, text: shortText(300), refs }).strict()).max(15),
          risk: z
            .object({
              score: z.number().int().min(0).max(100),
              level: z.enum(["low", "moderate", "high", "critical"]),
              horizonMs: int.nullable(),
              method: shortText(300),
              refs,
            })
            .strict()
            .nullable(),
          usage: z
            .object({
              steps: int,
              modelCalls: int,
              tokensIn: int,
              tokensOut: int,
              tokensEstimated: z.boolean(),
              toolCalls: int,
              elapsedMs: int,
            })
            .strict(),
          truncated: z.boolean(),
        })
        .strict(),
    },
    roles: AGENT,
  }),
  def({
    type: "mind.proposal.created",
    aggregate: "mind_proposal",
    current: 1,
    schemas: {
      1: z
        .object({
          runId: IdentifierSchema,
          agent: z.enum(AGENTS),
          origin: z.enum(["rule", "model"]),
          action: ActionSchema,
          paramsHash: hex64,
          rationale: shortText(400),
          refs,
          taint: z.array(ref).max(20),
          guardian: z
            .object({
              verdict: z.enum(["allow", "deny"]),
              reasons: z.array(shortText(300)).max(10),
            })
            .strict(),
        })
        .strict(),
    },
    roles: AGENT,
  }),
  def({
    type: "mind.proposal.decided",
    aggregate: "mind_proposal",
    current: 1,
    schemas: {
      1: z
        .object({
          runId: IdentifierSchema,
          decision: z.enum(["approve", "reject"]),
          paramsHash: hex64,
          note: shortText(500),
        })
        .strict(),
    },
    roles: DECIDERS,
  }),
  def({
    type: "mind.proposal.executed",
    aggregate: "mind_proposal",
    current: 1,
    schemas: {
      1: z
        .object({
          runId: IdentifierSchema,
          outcome: z.enum(["done", "failed", "skipped"]),
          kind: z.enum(ACTION_KINDS),
          resultRef: ref.nullable(),
          detail: shortText(300),
        })
        .strict(),
    },
    roles: DECIDERS,
  }),
  def({
    type: "mind.run.finished",
    aggregate: "mind_run",
    current: 1,
    schemas: {
      1: z
        .object({
          status: z.enum(RUN_STATUSES),
          approved: int,
          rejected: int,
          reason: shortText(300),
        })
        .strict(),
    },
    roles: AGENT,
  }),
];
