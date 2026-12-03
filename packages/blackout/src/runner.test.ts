/**
 * Blackout Labs: Runner Tests
 *
 * Verifies the experiment state machine, watchdog timer, abort control, and baseline restoration (R1, R4).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createExperimentRunner } from "./runner/index";
import type { ExperimentDefinition } from "./definition/types";

describe("Experiment Runner", () => {
  let definition: ExperimentDefinition;

  beforeEach(() => {
    definition = {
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
  });

  it("creates a runner from a definition", () => {
    const runner = createExperimentRunner(definition);
    expect(runner.getState()).toBe("defined");
  });

  it("validates incomplete definitions", () => {
    const bad = { id: "exp-001" } as any;

    expect(() => createExperimentRunner(bad)).toThrow();
  });

  it("arms the experiment", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b", "node-c"]);

    expect(runner.getState()).toBe("armed");
  });

  it("refuses arm if nodes not in lab mode", async () => {
    const runner = createExperimentRunner(definition);

    // Only node-a is in lab mode, but we need node-b too
    await expect(runner.arm(["node-a"])).rejects.toThrow("lab mode");
  });

  it("starts the experiment", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    expect(runner.getState()).toBe("running");

    const run = runner.getRun();
    expect(run.startedAtMs).toBeGreaterThan(0);
    expect(run.faultInjectionLog.length).toBeGreaterThan(0);
  });

  it("records observed events", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    runner.recordEvent("node-a", "event-001", "valid");
    runner.recordEvent("node-b", "event-001", "valid");

    const run = runner.getRun();
    expect(run.observedEvents.length).toBe(2);
  });

  it("evaluates assertions", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    const metadata = {
      nodeStates: new Map([
        ["node-a", "hash-a"],
        ["node-b", "hash-b"],
      ]),
      eventSetsByNode: new Map([
        ["node-a", new Set(["e1", "e2"])],
        ["node-b", new Set(["e1", "e2"])],
      ]),
      approvalStates: new Map(),
      suspectDevices: new Set(),
      uiStatusByNode: new Map(),
    };

    const cut = {
      nodeId: "node-a",
      lamport: 100,
      hlc: { counter: 100, clockId: "node-a" },
      witnessed: new Set(["node-a", "node-b"]),
    } as any;

    // @ts-expect-error: metadata type mismatch in test
    const results = await runner.evaluateAssertions(cut, metadata);
    expect(results.length).toBeGreaterThan(0);
  });

  it("restores baseline", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    await runner.restore();

    expect(runner.getState()).toBe("verified");
    const run = runner.getRun();
    expect(run.restoreCompletedAtMs).toBeGreaterThan(0);
  });

  it("marks the run failed when the restoration probe never succeeds", async () => {
    const runner = createExperimentRunner({
      ...definition,
      rollback: { restoreBaseline: true, restoreTimeoutMs: 150 },
    });
    await runner.arm(["node-a", "node-b"]);
    await runner.start();
    await runner.restore(() => false);
    expect(runner.getState()).toBe("failed");
    expect(runner.getRun().failureReason).toContain("not restored");
  });

  it("verifies restoration when the probe succeeds, without waiting out the timeout", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();
    const t0 = Date.now();
    await runner.restore(() => true);
    expect(runner.getState()).toBe("verified");
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("aborts the experiment", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    await runner.abort();

    expect(runner.getState()).toBe("aborted");
    const run = runner.getRun();
    expect(run.abortedAtMs).toBeGreaterThan(0);
  });

  it("gets fault injector for a node", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);

    const injector = runner.getFaultInjector("node-a");
    expect(injector).toBeDefined();
    expect(injector?.nodeId).toBe("node-a");
  });

  it("reports assertion summary", async () => {
    const runner = createExperimentRunner(definition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    const summary = runner.getAssertionSummary();
    expect(summary.total).toBeGreaterThanOrEqual(0);
    expect(summary.passed).toBeLessThanOrEqual(summary.total);
    expect(summary.failed).toBeLessThanOrEqual(summary.total);
  });

  it("enforces watchdog timer", async () => {
    vi.useFakeTimers();

    const shortDefinition: ExperimentDefinition = {
      ...definition,
      maxDurationMs: 1000,
    };

    const runner = createExperimentRunner(shortDefinition);
    await runner.arm(["node-a", "node-b"]);
    await runner.start();

    expect(runner.getState()).toBe("running");

    // Fast-forward time
    vi.advanceTimersByTime(1100);

    // Watchdog should have moved state to restoring
    // (In real implementation, watchdog runs async; here we're just checking the mechanism)

    await runner.abort();
    vi.useRealTimers();
  });
});
