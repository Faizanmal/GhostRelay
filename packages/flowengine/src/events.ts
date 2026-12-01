/**
 * FlowEngine ledger events (docs/api/events-catalog.md, section "FlowEngine v1"). Every payload carries `at`
 * (author's clock, display only). Instance events carry `epoch` for fencing.
 */
import { z } from "zod";
import {
  IdentifierSchema,
  type EventDefinition,
  type Payload,
  type Role,
} from "@ghostrelay/kernel/core";

export const FLOW_OPERATORS: readonly Role[] = ["owner", "admin", "operator"];
export const FLOW_RUNNERS: readonly Role[] = ["owner", "admin", "operator", "field"];

const at = z.number().int().min(0);
const epoch = z.number().int().min(1);
const stepKey = z.string().regex(/^[A-Za-z0-9_.:-]{1,200}$/);
const nodeId = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
const json = z.unknown();
const asPayload = (s: z.ZodType): z.ZodType<Payload> => s as unknown as z.ZodType<Payload>;
const def = (d: EventDefinition) => d;

export const STEP_FAILURE_REASONS = [
  "attempts",
  "ambiguous",
  "budget",
  "permanent",
  "approval-mismatch",
] as const;
export const DEFER_REASONS = ["delay", "retry", "edge-unavailable", "cloud-unavailable"] as const;

export const FLOW_EVENTS: readonly EventDefinition[] = [
  def({
    type: "workflow.definition.published",
    aggregate: "wf_def",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            version: z.number().int().min(1),
            graph: json,
            irHash: z.string().regex(/^[0-9a-f]{64}$/),
            templateId: z.string().max(60).nullable(),
            note: z.string().max(500),
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_OPERATORS,
  }),
  def({
    type: "workflow.definition.enabled",
    aggregate: "wf_def",
    current: 1,
    schemas: { 1: asPayload(z.object({ enabled: z.boolean(), at }).strict()) },
    roles: FLOW_OPERATORS,
  }),
  def({
    type: "workflow.instance.started",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            defId: IdentifierSchema,
            version: z.number().int().min(1),
            irHash: z.string().regex(/^[0-9a-f]{64}$/),
            trigger: z
              .object({
                kind: z.enum(["manual", "event", "schedule", "threshold", "test"]),
                eventId: z
                  .string()
                  .regex(/^[0-9a-f]{64}$/)
                  .nullable(),
                slot: z.number().int().nullable(),
                data: json,
              })
              .strict(),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.step.started",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({ stepKey, nodeId, attempt: z.number().int().min(1), input: json, epoch, at })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.step.completed",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({ stepKey, nodeId, port: z.string().regex(/^[a-z]+$/), output: json, epoch, at })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.step.failed",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            nodeId,
            attempt: z.number().int().min(1),
            error: z.string().max(1000),
            retryable: z.boolean(),
            retryAt: z.number().int().nullable(),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.step.deferred",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            nodeId,
            reason: z.enum(DEFER_REASONS),
            until: z.number().int().nullable(),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.step.deadlettered",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            nodeId,
            reason: z.enum(STEP_FAILURE_REASONS),
            error: z.string().max(1000),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.approval.requested",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            nodeId,
            prompt: z.string().max(4000),
            preview: json,
            paramsHash: z.string().regex(/^[0-9a-f]{64}$/),
            expiresAt: z.number().int(),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.approval.decided",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            decision: z.enum(["approve", "reject"]),
            paramsHash: z.string().regex(/^[0-9a-f]{64}$/),
            note: z.string().max(500),
            at,
          })
          .strict(),
      ),
    },
    // Human approval gate (AGENTS.md rule 14): operators only. Automation runs as field devices at most.
    roles: FLOW_OPERATORS,
  }),
  def({
    type: "workflow.deadletter.resolved",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            stepKey,
            action: z.enum(["retry", "skip", "abort"]),
            note: z.string().max(500),
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_OPERATORS,
  }),
  def({
    type: "workflow.instance.finished",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            status: z.enum(["completed", "failed"]),
            reason: z.string().max(500),
            epoch,
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_RUNNERS,
  }),
  def({
    type: "workflow.instance.cancelled",
    aggregate: "wf_instance",
    current: 1,
    schemas: { 1: asPayload(z.object({ reason: z.string().max(500), at }).strict()) },
    roles: FLOW_OPERATORS,
  }),
  def({
    type: "workflow.instance.takeover",
    aggregate: "wf_instance",
    current: 1,
    schemas: {
      1: asPayload(
        z
          .object({
            owner: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            epoch: z.number().int().min(2),
            reason: z.string().max(500),
            at,
          })
          .strict(),
      ),
    },
    roles: FLOW_OPERATORS,
  }),
];
export const FLOW_EVENT_TYPES = FLOW_EVENTS.map((d) => d.type);
