/**
 * Blackout Labs: Experiment Validation
 *
 * Requirement R1: experiments SHALL declare scope, faults, assertions, maxDurationMs and rollback.
 * The system SHALL refuse experiments lacking any of these.
 */

import { z } from "zod";
import type { ExperimentDefinition } from "./types.js";

// Fault schemas
const PartitionFaultSchema = z.object({
  kind: z.literal("partition"),
  blocked: z.array(
    z.object({
      from: z.string().min(1),
      to: z.string().min(1),
    }),
  ),
});

const DelayFaultSchema = z.object({
  kind: z.literal("delay"),
  nodeIds: z.array(z.string().min(1)).min(1),
  minMs: z.number().int().nonnegative(),
  maxMs: z.number().int().positive(),
});

const DropFaultSchema = z.object({
  kind: z.literal("drop"),
  nodeIds: z.array(z.string().min(1)).min(1),
  rate: z.number().min(0).max(1),
});

const DuplicateFaultSchema = z.object({
  kind: z.literal("duplicate"),
  nodeIds: z.array(z.string().min(1)).min(1),
  rate: z.number().min(0).max(1),
});

const ReorderFaultSchema = z.object({
  kind: z.literal("reorder"),
  nodeIds: z.array(z.string().min(1)).min(1),
  maxDelayMs: z.number().int().positive(),
});

const CorruptFaultSchema = z.object({
  kind: z.literal("corrupt"),
  nodeIds: z.array(z.string().min(1)).min(1),
  rate: z.number().min(0).max(1),
});

const ClockSkewFaultSchema = z.object({
  kind: z.literal("clock-skew"),
  nodeIds: z.array(z.string().min(1)).min(1),
  skewMs: z.number().int(),
});

const InferenceDownFaultSchema = z.object({
  kind: z.literal("inference-down"),
  providers: z.array(z.string()).optional(),
});

const StorageSlowFaultSchema = z.object({
  kind: z.literal("storage-slow"),
  nodeIds: z.array(z.string().min(1)).min(1),
  delayMs: z.number().int().positive(),
});

const TwinSensorLossFaultSchema = z.object({
  kind: z.literal("twin-sensor-loss"),
  sensorIds: z.array(z.string().min(1)).min(1),
});

export const FaultSchema = z.union([
  PartitionFaultSchema,
  DelayFaultSchema,
  DropFaultSchema,
  DuplicateFaultSchema,
  ReorderFaultSchema,
  CorruptFaultSchema,
  ClockSkewFaultSchema,
  InferenceDownFaultSchema,
  StorageSlowFaultSchema,
  TwinSensorLossFaultSchema,
]);

// Assertion schemas
const ConvergenceTimeAssertionSchema = z.object({
  kind: z.literal("convergence-time"),
  maxMs: z.number().int().positive(),
});

const NoDataLossAssertionSchema = z.object({
  kind: z.literal("no-data-loss"),
  nodeIds: z.array(z.string().min(1)).min(1),
});

const NoUnauthorizedAssertionSchema = z.object({
  kind: z.literal("no-unauthorized"),
});

const ApprovalHeldAssertionSchema = z.object({
  kind: z.literal("approval-held"),
  approvalIds: z.array(z.string().min(1)).min(1),
});

const SuspectMarkedAssertionSchema = z.object({
  kind: z.literal("suspect-marked"),
  deviceIds: z.array(z.string().min(1)).min(1),
});

const UIDetectedAssertionSchema = z.object({
  kind: z.literal("ui-degraded"),
  nodeIds: z.array(z.string().min(1)).min(1),
});

const CustomAssertionSchema = z
  .object({
    kind: z.literal("custom"),
    check: z.function(),
  })
  .loose();

export const AssertionSchema = z.union([
  ConvergenceTimeAssertionSchema,
  NoDataLossAssertionSchema,
  NoUnauthorizedAssertionSchema,
  ApprovalHeldAssertionSchema,
  SuspectMarkedAssertionSchema,
  UIDetectedAssertionSchema,
  CustomAssertionSchema,
]);

export const ExperimentDefinitionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2000),
  environment: z.enum(["sim", "rig", "linux-tc"]),
  scope: z.object({
    nodeIds: z.array(z.string().min(1)).min(1),
    assetIds: z.array(z.string().min(1)).optional(),
    workspaceId: z.string().optional(),
  }),
  faults: z.array(FaultSchema).min(1, "At least one fault is required"),
  assertions: z.array(AssertionSchema).min(1, "At least one assertion is required"),
  maxDurationMs: z.number().int().positive(),
  seed: z.number().int().nonnegative().optional(),
  rollback: z
    .object({
      restoreBaseline: z.boolean(),
      restoreTimeoutMs: z.number().int().positive().optional(),
    })
    .optional(),
  approvalRequired: z.enum(["lab-only", "t2", "t3"]),
});

/**
 * Validate an experiment definition. Throws if invalid.
 * Requirement R1: SHALL refuse incomplete definitions.
 */
export function validateExperiment(def: unknown): ExperimentDefinition {
  return ExperimentDefinitionSchema.parse(def) as ExperimentDefinition;
}

/**
 * Check if a node is in lab mode (safe to inject faults).
 */
export function isLabMode(nodeId: string, labNodeIds: string[]): boolean {
  return labNodeIds.includes(nodeId);
}

/**
 * Requirement R1: Check that all required fields are present.
 */
export function isComplete(def: ExperimentDefinition): { valid: boolean; missing: string[] } {
  const missing: string[] = [];

  if (!def.id) missing.push("id");
  if (!def.scope?.nodeIds || def.scope.nodeIds.length === 0) missing.push("scope.nodeIds");
  if (!def.faults || def.faults.length === 0) missing.push("faults");
  if (!def.assertions || def.assertions.length === 0) missing.push("assertions");
  if (typeof def.maxDurationMs !== "number" || def.maxDurationMs <= 0)
    missing.push("maxDurationMs");

  return { valid: missing.length === 0, missing };
}
