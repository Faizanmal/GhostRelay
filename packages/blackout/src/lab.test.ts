/**
 * Lab harness on real kernels and RelayNet sessions (BL-03, BL-04, BL-07): faults really reach the frames,
 * the nodes really diverge while faulted, and convergence, data and report come from measured state.
 */
import { describe, expect, it } from "vitest";
import { createFaultInjector, applyFault } from "./faults/index";
import { emptyStats, faultyLink, type LinkLike } from "./lab/link";
import { labUnsupportedReason, runLabExperiment, type LabSnapshot } from "./lab/index";
import { getScenario } from "./scenarios/index";

const scope = { nodeIds: ["site-a", "site-b", "site-c"] };

function sink(): LinkLike & { got: Uint8Array[] } {
  const got: Uint8Array[] = [];
  return {
    got,
    onMessage: null,
    onClose: null,
    bufferedAmount: () => 0,
    close: () => undefined,
    send: (b) => {
      got.push(b);
    },
  };
}

describe("faultyLink", () => {
  it("blocks partitioned directions only and passes frames through once faults are cleared", () => {
    const inj = createFaultInjector("a", 7);
    applyFault(inj, { kind: "partition", blocked: [{ from: "a", to: "b" }] });
    const stats = emptyStats();
    const ab = sink();
    const ac = sink();
    faultyLink(ab, "a", "b", inj, stats).send(new Uint8Array([1]));
    faultyLink(ac, "a", "c", inj, stats).send(new Uint8Array([2]));
    expect(ab.got).toHaveLength(0);
    expect(ac.got).toHaveLength(1);
    inj.activeFaults.clear();
    faultyLink(ab, "a", "b", inj, stats).send(new Uint8Array([3]));
    expect(ab.got).toHaveLength(1);
    expect(stats.partitioned).toBe(1);
  });

  it("drops, duplicates and corrupts at roughly the configured rates (seeded)", () => {
    const inj = createFaultInjector("a", 99);
    applyFault(inj, { kind: "drop", nodeIds: ["a"], rate: 0.3 });
    applyFault(inj, { kind: "duplicate", nodeIds: ["a"], rate: 0.2 });
    applyFault(inj, { kind: "corrupt", nodeIds: ["a"], rate: 0.05 });
    const stats = emptyStats();
    const out = sink();
    const link = faultyLink(out, "a", "b", inj, stats);
    for (let i = 0; i < 2000; i++) link.send(new Uint8Array(64).fill(i % 256));
    expect(stats.dropped / 2000).toBeGreaterThan(0.2);
    expect(stats.dropped / 2000).toBeLessThan(0.4);
    expect(stats.duplicated).toBeGreaterThan(100);
    expect(stats.corrupted).toBeGreaterThan(100);
    expect(out.got.length).toBe(2000 - stats.dropped + stats.duplicated);
  });

  it("does not affect a node the fault is not scoped to", () => {
    const inj = createFaultInjector("b", 1);
    applyFault(inj, { kind: "drop", nodeIds: ["a"], rate: 1 });
    const stats = emptyStats();
    const out = sink();
    faultyLink(out, "b", "a", inj, stats).send(new Uint8Array([1]));
    expect(out.got).toHaveLength(1);
  });
});

describe("lab experiments on real kernels and RelayNet sessions", () => {
  for (const id of ["site-partition-heal", "flapping-link", "duplicate-reorder-storm"]) {
    it(`${id}: nodes diverge under faults, then converge with every event and a passing report`, async () => {
      const scenario = getScenario(id);
      expect(scenario).toBeDefined();
      const def = scenario!.createExperiment(scope);
      expect(labUnsupportedReason(def)).toBeNull();
      const snaps: LabSnapshot[] = [];
      const result = await runLabExperiment(def, {
        faultHoldMs: 1500,
        writesPerNode: 4,
        onSnapshot: (s) => snaps.push(s),
      });
      expect(result.aborted).toBe(false);
      expect(result.run.state).toBe("verified");
      // Faults really acted on frames.
      const acted =
        result.link.partitioned +
        result.link.dropped +
        result.link.duplicated +
        result.link.delayed;
      expect(acted).toBeGreaterThan(0);
      // Final: identical state on all nodes, 12 lab writes on each.
      const hashes = new Set(result.run.nodeStates.map((n) => n.stateHashAfter));
      expect(hashes.size).toBe(1);
      expect(result.run.observedEvents).toHaveLength(12);
      expect(result.report.summary.pass).toBe(true);
      expect(result.report.summary.convergenceTimeMs).toBeGreaterThanOrEqual(0);
      expect(result.report.markdown).toContain("Convergence time");
      expect(result.report.markdown).toContain("All 3 nodes have the same");
      expect(snaps.at(-1)?.converged).toBe(true);
      if (id === "site-partition-heal") {
        // The partition really split the nodes: some snapshot during the fault was not converged.
        expect(snaps.some((s) => s.state === "running" && !s.converged)).toBe(true);
        // site-a was isolated: while faulted it held only its own writes, the others held each other's.
        const faulted = snaps.filter((s) => s.state === "running").at(-1);
        const a = faulted?.nodes.find((n) => n.nodeId === "site-a");
        const b = faulted?.nodes.find((n) => n.nodeId === "site-b");
        expect(a && b && a.events < b.events).toBe(true);
        expect(result.link.partitioned).toBeGreaterThan(0);
      }
    }, 60_000);
  }

  it("aborts on request, removes faults and reports the run as aborted", async () => {
    const def = getScenario("site-partition-heal")!.createExperiment(scope);
    const ctl = new AbortController();
    const result = await runLabExperiment(def, {
      faultHoldMs: 3000,
      writesPerNode: 6,
      onLog: (e) => {
        if (e.kind === "write") ctl.abort();
      },
      signal: ctl.signal,
    });
    expect(result.aborted).toBe(true);
    expect(result.run.state).toBe("aborted");
  }, 60_000);

  it("refuses scenarios whose faults the lab cannot apply, instead of faking them", async () => {
    for (const id of [
      "clock-skew",
      "inference-down",
      "twin-sensor-loss",
      "revoked-device-partition",
    ]) {
      const def = getScenario(id)!.createExperiment(scope);
      expect(labUnsupportedReason(def)).not.toBeNull();
      await expect(runLabExperiment(def)).rejects.toThrow(/cannot run in the lab/);
    }
  });
});
