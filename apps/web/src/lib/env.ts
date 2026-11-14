import { EnvironmentProfileSchema, isHardenedProfile } from "@ghostrelay/domain";
import { z } from "zod";

/**
 * Validated server-side configuration. Server code must read env through `getEnv()`, never
 * `process.env` directly. Invalid configuration fails fast with a message that never contains values.
 */
const ServerEnvSchema = z.object({
  GR_ENV: EnvironmentProfileSchema.default("local"),
  GR_SERVICE_NAME: z.string().min(1).default("ghostrelay-web"),
  GR_LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  GR_API_BASE_URL: z.url().default("http://127.0.0.1:8000"),
  GR_API_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(3000),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function parseEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = ServerEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid configuration: ${problems}`);
  }
  const env = result.data;
  if (isHardenedProfile(env.GR_ENV) && env.GR_LOG_LEVEL === "debug") {
    throw new ConfigError(`Invalid configuration: GR_LOG_LEVEL must not be debug in ${env.GR_ENV}`);
  }
  if (isHardenedProfile(env.GR_ENV) && new URL(env.GR_API_BASE_URL).protocol !== "https:") {
    throw new ConfigError(`Invalid configuration: GR_API_BASE_URL must use https in ${env.GR_ENV}`);
  }
  return env;
}

let cached: ServerEnv | undefined;

export function getEnv(): ServerEnv {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test helper. */
export function resetEnvCache(): void {
  cached = undefined;
}
