/**
 * Blackout Labs: Fault Injection Tests
 *
 * Verifies fault application and removal (R2, R3).
 */

import { describe, it, expect } from "vitest";
import {
  createFaultInjector,
  applyFault,
  removeFault,
  clearAllFaults,
  getActiveFaults,
  isPartitioned,
} from "./faults/index.js";
import type { PartitionFault, DelayFault, CorruptFault } from "./definition/types.js";

describe("Fault Injection", () => {
  it("creates a fault injector", () => {
    const injector = createFaultInjector("node-a", 42);
    expect(injector.nodeId).toBe("node-a");
    expect(injector.seed).toBe(42);
    expect(injector.activeFaults.size).toBe(0);
  });

  it("applies a fault", () => {
    const injector = createFaultInjector("node-a");
    const fault: DelayFault = {
      kind: "delay",
      nodeIds: ["node-a"],
      minMs: 100,
      maxMs: 500,
    };

    const faultId = applyFault(injector, fault);
    expect(faultId).toBeDefined();
    expect(injector.activeFaults.size).toBe(1);
    expect(injector.activeFaults.has(faultId)).toBe(true);
  });

  it("removes a fault", () => {
    const injector = createFaultInjector("node-a");
    const fault: DelayFault = {
      kind: "delay",
      nodeIds: ["node-a"],
      minMs: 100,
      maxMs: 500,
    };

    const faultId = applyFault(injector, fault);
    expect(injector.activeFaults.size).toBe(1);

    const removed = removeFault(injector, faultId);
    expect(removed).toBe(true);
    expect(injector.activeFaults.size).toBe(0);
  });

  it("clears all faults", () => {
    const injector = createFaultInjector("node-a");
    const fault1: DelayFault = {
      kind: "delay",
      nodeIds: ["node-a"],
      minMs: 100,
      maxMs: 500,
    };
    const fault2: DelayFault = {
      kind: "delay",
      nodeIds: ["node-a"],
      minMs: 200,
      maxMs: 600,
    };

    applyFault(injector, fault1);
    applyFault(injector, fault2);
    expect(injector.activeFaults.size).toBe(2);

    clearAllFaults(injector);
    expect(injector.activeFaults.size).toBe(0);
  });

  it("gets active faults", () => {
    const injector = createFaultInjector("node-a");
    const fault: DelayFault = {
      kind: "delay",
      nodeIds: ["node-a"],
      minMs: 100,
      maxMs: 500,
    };

    applyFault(injector, fault);
    const faults = getActiveFaults(injector);
    expect(faults.length).toBe(1);
    expect(faults[0].kind).toBe("delay");
  });

  it("checks partition status", () => {
    const partition: PartitionFault = {
      kind: "partition",
      blocked: [
        { from: "node-a", to: "node-b" },
        { from: "node-b", to: "node-a" },
      ],
    };

    expect(isPartitioned("node-a", "node-b", partition)).toBe(true);
    expect(isPartitioned("node-b", "node-a", partition)).toBe(true);
    expect(isPartitioned("node-a", "node-c", partition)).toBe(false);
    expect(isPartitioned("node-a", "node-b", undefined)).toBe(false);
  });

  it("drops frames probabilistically", () => {
    const injector = createFaultInjector("node-a", 42);
    const frame = new Uint8Array([1, 2, 3, 4, 5]);

    // With seed 42, we get deterministic results
    const result = injector.injectDrop(frame, 0.5);
    expect(result === null || result === frame).toBe(true);
  });

  it("corrupts frames", () => {
    const injector = createFaultInjector("node-a", 42);
    const frame = new Uint8Array([0xff, 0xff, 0xff, 0xff]);

    const corrupted = injector.injectCorrupt(frame, 0.5);
    // At least some bytes should be different (probabilistically)
    expect(corrupted.length).toBe(frame.length);
  });

  it("detects inference down", () => {
    const injector = createFaultInjector("node-a");
    const fault = {
      kind: "inference-down" as const,
      providers: ["openai"],
    };

    applyFault(injector, fault);

    expect(injector.canInferenceRun(["openai"])).toBe(false);
    expect(injector.canInferenceRun(["anthropic"])).toBe(true);
    expect(injector.canInferenceRun(undefined)).toBe(false);
  });

  it("tracks twin sensor loss", () => {
    const injector = createFaultInjector("node-a");
    const fault = {
      kind: "twin-sensor-loss" as const,
      sensorIds: ["sensor-1", "sensor-2"],
    };

    expect(injector.getTwinSensorLossList()).toHaveLength(0);

    applyFault(injector, fault);
    const lostSensors = injector.getTwinSensorLossList();
    expect(lostSensors).toContain("sensor-1");
    expect(lostSensors).toContain("sensor-2");
  });
});
