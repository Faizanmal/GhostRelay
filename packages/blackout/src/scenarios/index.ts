/**
 * Blackout Labs: Scenario Library
 *
 * Requirement R5: Ship 7 scenarios: site partition and heal, flapping link, clock skew,
 * revoked device during partition, inference down, duplicate/reorder storm, twin sensor loss.
 */

import type {
  Scenario,
  Fault,
  PartitionFault,
  DropFault,
  DuplicateFault,
  ClockSkewFault,
  InferenceDownFault,
  TwinSensorLossFault,
} from "../definition/types";

/**
 * Scenario 1: Site partition and heal
 * Simulates two sites becoming unreachable, then reconnecting.
 */
export const sitePartitionAndHeal: Scenario = {
  id: "site-partition-heal",
  name: "Site Partition and Heal",
  description:
    "One site loses every link, keeps working offline, then reconnects. Verifies that divergent changes converge after healing.",
  createExperiment: (scope) => {
    const [node1, node2] = scope.nodeIds;

    if (!node1 || !node2) {
      throw new Error("Site partition scenario requires at least 2 nodes");
    }

    // The first site loses every link (both directions), so no other node can relay around the cut.
    const others = scope.nodeIds.filter((n) => n !== node1);
    const partitionFault: PartitionFault = {
      kind: "partition",
      blocked: others.flatMap((n) => [
        { from: node1, to: n },
        { from: n, to: node1 },
      ]),
    };
    const faults: Fault[] = [partitionFault];

    return {
      id: `exp-site-partition-${Date.now()}`,
      title: "Site Partition and Heal",
      description: "Two sites become unreachable, then reconnect",
      environment: "sim",
      scope,
      faults,
      assertions: [
        {
          kind: "convergence-time",
          maxMs: 5000,
        },
        {
          kind: "no-data-loss",
          // Every node in scope must end with the same events, not just the first two.
          nodeIds: [...scope.nodeIds],
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
      seed: 42,
    };
  },
};

/**
 * Scenario 2: Flapping link
 * Simulates packet loss and recovery on a link (e.g., bad WiFi).
 */
export const flappingLink: Scenario = {
  id: "flapping-link",
  name: "Flapping Link",
  description: "Packet loss on a link causes drops and duplicates; link eventually stabilizes.",
  createExperiment: (scope) => {
    const [node1, node2] = scope.nodeIds;

    if (!node1 || !node2) {
      throw new Error("Flapping link scenario requires at least 2 nodes");
    }

    const dropFault: DropFault = {
      kind: "drop",
      nodeIds: [node1],
      rate: 0.3, // 30% packet loss
    };

    const duplicateFault: DuplicateFault = {
      kind: "duplicate",
      nodeIds: [node1],
      rate: 0.1, // 10% duplication
    };

    return {
      id: `exp-flapping-link-${Date.now()}`,
      title: "Flapping Link",
      description: "Packet loss and duplication on a link",
      environment: "rig",
      scope,
      faults: [dropFault, duplicateFault],
      assertions: [
        {
          kind: "convergence-time",
          maxMs: 10000,
        },
        {
          kind: "no-data-loss",
          // Every node in scope must end with the same events, not just the first two.
          nodeIds: [...scope.nodeIds],
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
    };
  },
};

/**
 * Scenario 3: Clock skew
 * Simulates a clock drift of ±1 hour on a node.
 */
export const clockSkewScenario: Scenario = {
  id: "clock-skew",
  name: "Clock Skew ±1h",
  description: "A node clock drifts ±1 hour. Verifies that HLC and timers are resilient.",
  createExperiment: (scope) => {
    const [node1] = scope.nodeIds;

    if (!node1) {
      throw new Error("Clock skew scenario requires at least 1 node");
    }

    const skewFault: ClockSkewFault = {
      kind: "clock-skew",
      nodeIds: [node1],
      skewMs: 60 * 60 * 1000, // +1 hour
    };

    return {
      id: `exp-clock-skew-${Date.now()}`,
      title: "Clock Skew ±1h",
      description: "Node clock drifts 1 hour forward",
      environment: "sim",
      scope,
      faults: [skewFault],
      assertions: [
        {
          kind: "convergence-time",
          maxMs: 5000,
        },
        {
          kind: "no-unauthorized",
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
      seed: 43,
    };
  },
};

/**
 * Scenario 4: Inference provider down
 * Simulates a model provider returning 503 errors.
 */
export const inferenceDownScenario: Scenario = {
  id: "inference-down",
  name: "Inference Provider Down",
  description: "Model provider is unavailable. Workflow system degrades gracefully.",
  createExperiment: (scope) => {
    const inferenceFault: InferenceDownFault = {
      kind: "inference-down",
      providers: ["openai", "anthropic"],
    };

    return {
      id: `exp-inference-down-${Date.now()}`,
      title: "Inference Provider Down",
      description: "Model providers are unavailable",
      environment: "rig",
      scope,
      faults: [inferenceFault],
      assertions: [
        {
          kind: "ui-degraded",
          nodeIds: scope.nodeIds,
        },
      ],
      maxDurationMs: 20000,
      approvalRequired: "lab-only",
    };
  },
};

/**
 * Scenario 5: Duplicate/reorder storm
 * Simulates severe packet duplication and reordering.
 */
export const duplicateReorderStorm: Scenario = {
  id: "duplicate-reorder-storm",
  name: "Duplicate/Reorder Storm",
  description: "Packets are heavily duplicated and reordered. RelayNet must handle gracefully.",
  createExperiment: (scope) => {
    const [node1] = scope.nodeIds;

    if (!node1) {
      throw new Error("Duplicate/reorder scenario requires at least 1 node");
    }

    const duplicateFault: DuplicateFault = {
      kind: "duplicate",
      nodeIds: [node1],
      rate: 0.5, // 50% duplication
    };

    const reorderFault = {
      kind: "reorder" as const,
      nodeIds: [node1],
      maxDelayMs: 5000,
    };

    return {
      id: `exp-storm-${Date.now()}`,
      title: "Duplicate/Reorder Storm",
      description: "Heavy packet duplication and reordering",
      environment: "sim",
      scope,
      faults: [duplicateFault, reorderFault],
      assertions: [
        {
          kind: "no-data-loss",
          nodeIds: scope.nodeIds,
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
      seed: 44,
    };
  },
};

/**
 * Scenario 6: Twin sensor loss
 * Simulates a telemetry source disconnecting from a twin.
 */
export const twinSensorLoss: Scenario = {
  id: "twin-sensor-loss",
  name: "Twin Sensor Loss",
  description: "A sensor stops reporting. Twin detects stale telemetry and alerts.",
  createExperiment: (scope) => {
    const sensorFault: TwinSensorLossFault = {
      kind: "twin-sensor-loss",
      sensorIds: ["sensor-temp-1", "sensor-pressure-1"],
    };

    return {
      id: `exp-sensor-loss-${Date.now()}`,
      title: "Twin Sensor Loss",
      description: "Telemetry sources go offline",
      environment: "rig",
      scope,
      faults: [sensorFault],
      assertions: [
        {
          kind: "ui-degraded",
          nodeIds: scope.nodeIds,
        },
      ],
      maxDurationMs: 20000,
      approvalRequired: "lab-only",
    };
  },
};

/**
 * Scenario 7: Revoked device during partition
 * Simulates a device being revoked while partitioned.
 * Verifies that revocation is eventually enforced.
 */
export const revokedDeviceDuringPartition: Scenario = {
  id: "revoked-device-partition",
  name: "Revoked Device During Partition",
  description:
    "A device is revoked while partitioned from the root authority. " +
    "Verifies that revocation is eventually respected after healing.",
  createExperiment: (scope) => {
    const [node1, node2] = scope.nodeIds;

    if (!node1 || !node2) {
      throw new Error("Revoked device scenario requires at least 2 nodes");
    }

    const partitionFault: PartitionFault = {
      kind: "partition",
      blocked: [{ from: node1, to: node2 }],
    };

    return {
      id: `exp-revoked-partition-${Date.now()}`,
      title: "Revoked Device During Partition",
      description: "Device revocation enforced after partition heals",
      environment: "sim",
      scope,
      faults: [partitionFault],
      assertions: [
        {
          kind: "suspect-marked",
          deviceIds: scope.nodeIds,
        },
        {
          kind: "convergence-time",
          maxMs: 10000,
        },
      ],
      maxDurationMs: 30000,
      approvalRequired: "lab-only",
      seed: 45,
    };
  },
};

/**
 * All built-in scenarios (Requirement R5: 7 scenarios).
 */
export const builtInScenarios: Scenario[] = [
  sitePartitionAndHeal,
  flappingLink,
  clockSkewScenario,
  inferenceDownScenario,
  duplicateReorderStorm,
  twinSensorLoss,
  revokedDeviceDuringPartition,
];

/**
 * Get a scenario by id.
 */
export function getScenario(id: string): Scenario | undefined {
  return builtInScenarios.find((s) => s.id === id);
}

/**
 * List all available scenarios.
 */
export function listScenarios(): Scenario[] {
  return [...builtInScenarios];
}
