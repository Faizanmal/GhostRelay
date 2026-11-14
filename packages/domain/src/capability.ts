import { z } from "zod";

/**
 * Honest capability labels (AGENTS.md rule 13, INV-10).
 * Every API response that can carry simulated or experimental data must expose one.
 */
export const CAPABILITY_STATUSES = ["REAL", "SIMULATED", "EXPERIMENTAL", "UNIMPLEMENTED"] as const;

export const CapabilityStatusSchema = z.enum(CAPABILITY_STATUSES);
export type CapabilityStatus = z.infer<typeof CapabilityStatusSchema>;
