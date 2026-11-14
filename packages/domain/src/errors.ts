import { z } from "zod";

/** Closed error taxonomy (docs/architecture/01-components.md section 7). */
export const ERROR_CODES = [
  "ValidationError",
  "AuthzError",
  "IntegrityError",
  "ConflictError",
  "DependencyUnavailable",
  "PolicyDenied",
  "Internal",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/** RFC 9457 problem details. */
export const ProblemDetailsSchema = z.object({
  type: z.string().default("about:blank"),
  title: z.string(),
  status: z.number().int().min(100).max(599),
  detail: z.string().optional(),
  code: ErrorCodeSchema.optional(),
  instance: z.string().optional(),
});
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
