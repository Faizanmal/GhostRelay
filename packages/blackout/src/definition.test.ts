/**
 * Blackout Labs: Definition and Validation Tests
 *
 * Verifies that experiment schemas enforce completeness (R1).
 */

import { describe, it, expect } from "vitest";
import { validateExperiment, isComplete, isLabMode } from "./definition/index.js";
import type { ExperimentDefinition } from "./definition/types.js";

describe("Experiment Definition", () => {
  it("validates a complete experiment", () => {
    const def: ExperimentDefinition = {
      id: "exp-001",
      title: "Test Experiment",
      description: "A test experiment",
      environment: "sim",
      scope: { nodeIds: ["node-a", "node-b"] },
      faults: [
        {
          kind: "delay",
          nodeIds: ["node-a"],
          minMs: 100,
          maxMs: 500,
        },
      ],
      assertions: [
        {
          kind: "convergence-time",
          maxMs: 5000,
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
    };

    const result = validateExperiment(def);
    expect(result).toBeDefined();
    expect(result.id).toBe("exp-001");
  });

  it("rejects incomplete experiments", () => {
    const incomplete = {
      id: "exp-001",
      // missing title, description, environment, etc.
    };

    expect(() => validateExperiment(incomplete)).toThrow();
  });

  it("checks completeness", () => {
    const def: ExperimentDefinition = {
      id: "exp-001",
      title: "Test",
      description: "Test",
      environment: "sim",
      scope: { nodeIds: ["node-a"] },
      faults: [{ kind: "delay", nodeIds: ["node-a"], minMs: 100, maxMs: 500 }],
      assertions: [{ kind: "convergence-time", maxMs: 5000 }],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
    };

    const complete = isComplete(def);
    expect(complete.valid).toBe(true);
    expect(complete.missing).toHaveLength(0);
  });

  it("detects missing fields", () => {
    const incomplete = {
      id: "exp-001",
      scope: { nodeIds: ["node-a"] },
    } as any;

    const check = isComplete(incomplete);
    expect(check.valid).toBe(false);
    expect(check.missing.length).toBeGreaterThan(0);
  });

  it("checks lab mode membership", () => {
    const labNodeIds = ["node-a", "node-b"];

    expect(isLabMode("node-a", labNodeIds)).toBe(true);
    expect(isLabMode("node-c", labNodeIds)).toBe(false);
  });

  it("rejects faults without nodes", () => {
    const badFault = {
      kind: "delay",
      nodeIds: [] as string[],
      minMs: 100,
      maxMs: 500,
    };

    expect(() =>
      validateExperiment({
        id: "exp-001",
        title: "Test",
        description: "Test",
        environment: "sim",
        scope: { nodeIds: ["node-a"] },
        faults: [badFault],
        assertions: [{ kind: "convergence-time", maxMs: 5000 }],
        maxDurationMs: 30000,
        approvalRequired: "lab-only",
      }),
    ).toThrow();
  });

  it("requires at least one fault", () => {
    const nofault = {
      id: "exp-001",
      title: "Test",
      description: "Test",
      environment: "sim",
      scope: { nodeIds: ["node-a"] },
      faults: [] as any[],
      assertions: [{ kind: "convergence-time", maxMs: 5000 }],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
    };

    expect(() => validateExperiment(nofault)).toThrow();
  });

  it("requires at least one assertion", () => {
    const noassertion = {
      id: "exp-001",
      title: "Test",
      description: "Test",
      environment: "sim",
      scope: { nodeIds: ["node-a"] },
      faults: [{ kind: "delay", nodeIds: ["node-a"], minMs: 100, maxMs: 500 }],
      assertions: [] as any[],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
    };

    expect(() => validateExperiment(noassertion)).toThrow();
  });
});
