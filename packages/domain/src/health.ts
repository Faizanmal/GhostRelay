import { z } from "zod";
import { CapabilityStatusSchema } from "./capability";

export const DependencyStateSchema = z.enum(["up", "degraded", "down", "disabled"]);
export type DependencyState = z.infer<typeof DependencyStateSchema>;

export const DependencyStatusSchema = z.object({
  name: z.string().min(1),
  state: DependencyStateSchema,
  capability: CapabilityStatusSchema,
  latencyMs: z.number().nonnegative().optional(),
  detail: z.string().optional(),
});
export type DependencyStatus = z.infer<typeof DependencyStatusSchema>;

/** Liveness: the process is running. No dependency checks (INV: never block on the network). */
export const LivenessResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.string().min(1),
  version: z.string().min(1),
});
export type LivenessResponse = z.infer<typeof LivenessResponseSchema>;

export const ReadinessResponseSchema = z.object({
  status: z.enum(["ready", "not_ready"]),
  service: z.string().min(1),
  version: z.string().min(1),
  profile: z.string().min(1),
  dependencies: z.array(DependencyStatusSchema),
});
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;

/**
 * A service is ready iff no dependency is `down`. `degraded` and `disabled` do not block readiness
 * (disabled dependencies were intentionally not enabled for this run; degraded ones still work).
 */
export function aggregateReadiness(
  dependencies: readonly DependencyStatus[],
): "ready" | "not_ready" {
  return dependencies.some((d) => d.state === "down") ? "not_ready" : "ready";
}
