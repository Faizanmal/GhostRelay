import { z } from "zod";

/** Environment profiles. Every service validates its configuration against one of these. */
export const ENVIRONMENT_PROFILES = ["local", "test", "ci", "staging", "production"] as const;

export const EnvironmentProfileSchema = z.enum(ENVIRONMENT_PROFILES);
export type EnvironmentProfile = z.infer<typeof EnvironmentProfileSchema>;

/** Profiles where stricter safety rules apply (no default secrets, no debug output). */
export function isHardenedProfile(profile: EnvironmentProfile): boolean {
  return profile === "staging" || profile === "production";
}

/** Infrastructure dependencies a service can be told to use. Disabled ones are never probed. */
export const DEPENDENCY_NAMES = ["postgres", "redis", "nats", "mqtt", "s3"] as const;
export const DependencyNameSchema = z.enum(DEPENDENCY_NAMES);
export type DependencyName = z.infer<typeof DependencyNameSchema>;
