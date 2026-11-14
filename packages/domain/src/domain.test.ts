import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CAPABILITY_STATUSES,
  CapabilityStatusSchema,
  DependencyStatusSchema,
  ENVIRONMENT_PROFILES,
  ProblemDetailsSchema,
  ReadinessResponseSchema,
  aggregateReadiness,
  isHardenedProfile,
  type DependencyStatus,
} from "./index";

const dependency = fc.record({
  name: fc.string({ minLength: 1 }),
  state: fc.constantFrom("up", "degraded", "down", "disabled"),
  capability: fc.constantFrom(...CAPABILITY_STATUSES),
}) satisfies fc.Arbitrary<DependencyStatus>;

describe("capability labels", () => {
  it("accepts exactly the four honest labels", () => {
    for (const label of CAPABILITY_STATUSES) {
      expect(CapabilityStatusSchema.parse(label)).toBe(label);
    }
    expect(CapabilityStatusSchema.safeParse("PRODUCTION").success).toBe(false);
  });
});

describe("profiles", () => {
  it("hardens only staging and production", () => {
    const hardened = ENVIRONMENT_PROFILES.filter((p) => isHardenedProfile(p));
    expect(hardened).toEqual(["staging", "production"]);
  });
});

describe("aggregateReadiness", () => {
  it("is not_ready iff any dependency is down (property)", () => {
    fc.assert(
      fc.property(fc.array(dependency), (deps) => {
        const expected = deps.some((d) => d.state === "down") ? "not_ready" : "ready";
        expect(aggregateReadiness(deps)).toBe(expected);
      }),
      { numRuns: 1000 },
    );
  });

  it("is independent of dependency order (property)", () => {
    fc.assert(
      fc.property(fc.array(dependency), (deps) => {
        expect(aggregateReadiness([...deps].reverse())).toBe(aggregateReadiness(deps));
      }),
      { numRuns: 500 },
    );
  });

  it("is ready for an empty dependency list", () => {
    expect(aggregateReadiness([])).toBe("ready");
  });
});

describe("schemas", () => {
  it("rejects a dependency with an unknown state", () => {
    expect(
      DependencyStatusSchema.safeParse({ name: "x", state: "weird", capability: "REAL" }).success,
    ).toBe(false);
  });

  it("round-trips a readiness response", () => {
    const body = {
      status: "ready",
      service: "ghostrelay-api",
      version: "0.1.0",
      profile: "local",
      dependencies: [{ name: "postgres", state: "up", capability: "REAL", latencyMs: 3 }],
    };
    expect(ReadinessResponseSchema.parse(body)).toEqual(body);
  });

  it("defaults problem type to about:blank", () => {
    expect(ProblemDetailsSchema.parse({ title: "Nope", status: 400 }).type).toBe("about:blank");
  });
});
