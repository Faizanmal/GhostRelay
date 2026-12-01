import { asText } from "@ghostrelay/kernel/core";
/**
 * End to end on one node: demo twin → deterministic simulator → engine → ledger. Each scenario must produce
 * the expected detections, and normal operation must produce none (false-positive check).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { buildModel } from "./model";
import { deriveStates, openAlertsFrom } from "./state";
import { driver, founder, openAlerts, seedDemo, type Node } from "./test-support";

async function fresh(): Promise<Node> {
  const n = await founder();
  await seedDemo(n);
  return n;
}

function statesOf(n: Node, d: ReturnType<typeof driver>, t: number) {
  return deriveStates({
    model: buildModel(n.kernel),
    openAlerts: openAlertsFrom(n.kernel.rows("tw_alerts")),
    lastReading: (s) => d.engine.lastReading(s),
    simulatedStream: (s) => d.engine.isSimulated(s),
    tRef: t,
    staleMs: d.engine.staleMs,
  });
}

describe("demo twin", () => {
  let n: Node;
  beforeAll(async () => {
    n = await fresh();
  });

  it("defines the warehouse: zones, racks, conveyors, equipment, electrical, sensors, access points", () => {
    const m = buildModel(n.kernel);
    const kinds = new Set([...m.entities.values()].map((e) => e.kind));
    for (const k of [
      "zone",
      "rack",
      "conveyor",
      "sorter",
      "drive",
      "workbench",
      "switchgear",
      "mcc",
      "ups",
      "env_sensor",
      "gateway",
      "dock_door",
      "personnel_gate",
      "emergency_exit",
    ])
      expect(kinds.has(k as never), k).toBe(true);
    expect(m.entities.size).toBeGreaterThan(90);
    expect(m.edges.length).toBeGreaterThan(80);
    expect(m.hiddenEdges).toHaveLength(0);
    expect(m.streams.size).toBeGreaterThan(70);
  });

  it("normal operation for 30 simulated minutes raises no alerts", async () => {
    const d = driver(n);
    await d.run(0, 1800);
    expect(
      openAlerts(n.kernel).map((a) => `${asText(a["ruleId"])} ${asText(a["entityId"])}`),
    ).toEqual([]);
    expect(n.kernel.rows("tw_alerts")).toHaveLength(0);
    expect(d.engine.stats.accepted).toBeGreaterThan(1800 * 70);
    const states = statesOf(n, d, d.sim.timeOf(1799));
    const counts = new Map<string, number>();
    for (const s of states.values()) counts.set(s.state, (counts.get(s.state) ?? 0) + 1);
    expect(counts.get("failed") ?? 0).toBe(0);
    expect(counts.get("degraded") ?? 0).toBe(0);
    expect(counts.get("unknown") ?? 0).toBe(0);
    const monitored = [...buildModel(n.kernel).entities.values()].filter(
      (e) => e.streams.length > 0,
    ).length;
    expect(counts.get("nominal") ?? 0).toBe(monitored);
    expect(counts.get("unmonitored") ?? 0).toBe(states.size - monitored);
    expect(
      [...states.values()].filter((s) => s.state === "nominal").every((s) => s.simulated),
    ).toBe(true);
  }, 300_000);
});

describe("fault scenarios", () => {
  it("abnormal temperature: HVAC-01 stops, storage zone sensors raise warnings then criticals, then clear", async () => {
    const n = await fresh();
    await n.run({
      op: "scenario.schedule",
      scenario: "overheat",
      targetId: "hvac-01",
      startTick: 120,
      durationTicks: 900,
    });
    const d = driver(n);
    await d.run(0, 700);
    const open = openAlerts(n.kernel);
    const tempCrit = open.filter((a) => a["ruleId"] === "temp-env-crit").map((a) => a["entityId"]);
    expect(tempCrit.sort()).toEqual(["env-03", "env-04", "env-05", "env-06"]);
    expect(open.some((a) => a["ruleId"] === "pwr-hvac-loss" && a["entityId"] === "hvac-01")).toBe(
      true,
    );
    // Zones outside storage stay normal.
    expect(
      open.filter(
        (a) =>
          a["ruleId"] === "temp-env-warn" &&
          !["env-03", "env-04", "env-05", "env-06"].includes(asText(a["entityId"])),
      ),
    ).toEqual([]);
    // HVAC-01 is high criticality and the root cause: one proposal for it; sensors are low and get none.
    const triggers = n.kernel.rows("tw_triggers");
    expect(triggers.map((t) => t["entityId"])).toContain("hvac-01");
    expect(triggers.every((t) => t["simulated"] === true)).toBe(true);
    await d.run(700, 1300);
    expect(openAlerts(n.kernel).filter((a) => asText(a["ruleId"]).startsWith("temp-env"))).toEqual(
      [],
    );
    expect(openAlerts(n.kernel).filter((a) => a["entityId"] === "hvac-01")).toEqual([]);
  }, 300_000);

  it("equipment degradation: CUSUM detects drift before thresholds, then vibration critical, then the drive trips", async () => {
    const n = await fresh();
    await n.run({
      op: "scenario.schedule",
      scenario: "degradation",
      targetId: "dr-02",
      startTick: 120,
      durationTicks: 1200,
    });
    const d = driver(n);
    await d.run(0, 1400);
    const all = n.kernel.rows("tw_alerts").filter((a) => a["entityId"] === "dr-02");
    const firstAt = (rule: string) =>
      Math.min(...all.filter((a) => a["ruleId"] === rule).map((a) => Number(a["raisedAt"])));
    const cusum = firstAt("cusum-vibration");
    const warn = firstAt("vib-drive-warn");
    const crit = firstAt("vib-drive-crit");
    const trip = firstAt("pwr-drive-loss");
    expect(Number.isFinite(cusum)).toBe(true);
    expect(cusum).toBeLessThan(warn);
    expect(warn).toBeLessThan(crit);
    expect(crit).toBeLessThan(trip);
    // Downstream belts stop when the drive trips (impact), but get no work order proposals of their own.
    expect(
      n.kernel
        .rows("tw_alerts")
        .some((a) => a["entityId"] === "cv-03" && a["ruleId"] === "speed-conv-low"),
    ).toBe(true);
    const proposals = n.kernel.rows("tw_triggers").map((t) => asText(t["entityId"]));
    expect(proposals).toContain("dr-02");
    expect(proposals.filter((p) => p.startsWith("cv-"))).toEqual([]);
    // After the run ends (repaired), alerts clear.
    await d.run(1400, 1500);
    expect(openAlerts(n.kernel).filter((a) => a["entityId"] === "dr-02")).toEqual([]);
  }, 300_000);

  it("device disconnection: GW-02 goes silent, delivered streams go stale, states become unknown, then recover", async () => {
    const n = await fresh();
    await n.run({
      op: "scenario.schedule",
      scenario: "disconnection",
      targetId: "gw-02",
      startTick: 100,
      durationTicks: 300,
    });
    const d = driver(n);
    await d.run(0, 250);
    const stale = openAlerts(n.kernel).filter((a) => a["severity"] === "stale");
    const entities = new Set(stale.map((a) => asText(a["entityId"])));
    for (const e of [
      "gw-02",
      "env-04",
      "env-07",
      "env-08",
      "dr-01",
      "dr-02",
      "dr-03",
      "dr-04",
      "exit-02",
      "gate-01",
    ])
      expect(entities.has(e), e).toBe(true);
    for (const e of ["gw-01", "env-01", "mcc-a"]) expect(entities.has(e), e).toBe(false);
    const states = statesOf(n, d, d.sim.timeOf(249));
    expect(states.get("env-04")?.state).toBe("unknown");
    expect(states.get("env-01")?.state).toBe("nominal");
    // Drives keep their power/current streams (via PM-01/PM-02 on GW-03): partially stale is still unknown.
    expect(states.get("dr-01")?.state).toBe("unknown");
    expect(states.get("dr-01")?.staleStreams.sort()).toEqual([
      "dr-01.temperature",
      "dr-01.vibration",
    ]);
    await d.run(250, 450);
    expect(openAlerts(n.kernel).filter((a) => a["severity"] === "stale")).toEqual([]);
    expect(statesOf(n, d, d.sim.timeOf(449)).get("env-04")?.state).toBe("nominal");
  }, 300_000);

  it("recoverable failure: MCC-A trips, dependents are impacted, one root-cause proposal, everything clears", async () => {
    const n = await fresh();
    await n.run({
      op: "scenario.schedule",
      scenario: "recoverable_failure",
      targetId: "mcc-a",
      startTick: 120,
      durationTicks: 300,
    });
    const d = driver(n);
    await d.run(0, 300);
    const states = statesOf(n, d, d.sim.timeOf(299));
    expect(states.get("mcc-a")?.state).toBe("failed");
    expect(states.get("dr-01")?.state).toBe("failed");
    expect(states.get("dr-01")?.impactedBy?.[0]).toBe("mcc-a");
    expect(states.get("pal-01")?.impactedBy).not.toBeNull(); // downstream through the sorter and line
    expect(states.get("mcc-b")?.state).toBe("nominal");
    const proposals = n.kernel.rows("tw_triggers").map((t) => asText(t["entityId"]));
    expect(proposals).toEqual(["mcc-a"]);
    expect(d.engine.stats.suppressedProposals).toBeGreaterThan(0);
    await d.run(300, 520);
    expect(openAlerts(n.kernel)).toEqual([]);
  }, 300_000);
});
