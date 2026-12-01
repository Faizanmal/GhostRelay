/**
 * Blackout Labs: Experiment Definition and Types
 * ADR 0030: controlled resilience and chaos testing
 *
 * Scope:
 * - Define experiments with faults, assertions, safety bounds
 * - Record all state changes as signed ledger events
 * - Protect against unintended failures: require explicit scope, lab mode, watchdog timer
 */

import type { Cut } from '@ghostrelay/timemachine';

/**
 * Fault type: what breaks during an experiment.
 * All faults are in-flight only; stored data is never corrupted.
 */
export type FaultKind =
  | 'partition'      // Network partition between nodes
  | 'delay'          // Add latency to messages
  | 'drop'           // Discard messages
  | 'duplicate'      // Repeat messages
  | 'reorder'        // Out-of-order delivery
  | 'corrupt'        // Bit-flip in-flight frames
  | 'clock-skew'     // Virtual clock drift (sim) or Clock port override (rig)
  | 'inference-down' // Model provider unavailable
  | 'storage-slow'   // Storage latency (sim only)
  | 'twin-sensor-loss'; // Twin telemetry source disconnect

/**
 * Partition fault: specify which nodes can't reach which.
 * Partition is directional: A→B blocked means A cannot reach B,
 * but B can still reach A (asymmetric, like a one-way firewall).
 */
export interface PartitionFault {
  kind: 'partition';
  blocked: { from: string; to: string }[];
}

/** Delay fault: add milliseconds to message delivery. */
export interface DelayFault {
  kind: 'delay';
  nodeIds: string[];
  minMs: number;
  maxMs: number;
}

/** Drop fault: lose a fraction of messages. */
export interface DropFault {
  kind: 'drop';
  nodeIds: string[];
  rate: number; // 0.0 to 1.0
}

/** Duplicate fault: repeat messages with a probability. */
export interface DuplicateFault {
  kind: 'duplicate';
  nodeIds: string[];
  rate: number; // 0.0 to 1.0
}

/** Reorder fault: deliver messages out of order. */
export interface ReorderFault {
  kind: 'reorder';
  nodeIds: string[];
  maxDelayMs: number;
}

/** Corrupt fault: flip bits in in-flight frames. */
export interface CorruptFault {
  kind: 'corrupt';
  nodeIds: string[];
  rate: number; // 0.0 to 1.0 (fraction of bytes)
}

/** Clock skew: drift the clock forward or backward. */
export interface ClockSkewFault {
  kind: 'clock-skew';
  nodeIds: string[];
  skewMs: number; // positive or negative
}

/** Inference down: model provider returns 503. */
export interface InferenceDownFault {
  kind: 'inference-down';
  providers?: string[]; // e.g., ['openai', 'anthropic']; undefined = all
}

/** Storage slow: add latency to reads/writes. */
export interface StorageSlowFault {
  kind: 'storage-slow';
  nodeIds: string[];
  delayMs: number;
}

/** Twin sensor loss: disconnect a telemetry source. */
export interface TwinSensorLossFault {
  kind: 'twin-sensor-loss';
  sensorIds: string[]; // e.g., ['sensor-1', 'sensor-2']
}

export type Fault =
  | PartitionFault
  | DelayFault
  | DropFault
  | DuplicateFault
  | ReorderFault
  | CorruptFault
  | ClockSkewFault
  | InferenceDownFault
  | StorageSlowFault
  | TwinSensorLossFault;

/**
 * Assertion: a machine-checkable resilience property.
 * Results are recorded and rendered into reports; never fabricated.
 */
export type AssertionKind =
  | 'convergence-time'    // How long until all nodes agree
  | 'no-data-loss'        // Event sets equal across replicas
  | 'no-unauthorized'     // No VALID events from revoked devices
  | 'approval-held'       // Approvals not bypassed
  | 'suspect-marked'      // Suspect devices properly flagged
  | 'ui-degraded'         // UI correctly shows OFFLINE/DEGRADED
  | 'custom';             // User-supplied predicate

export interface ConvergenceTimeAssertion {
  kind: 'convergence-time';
  maxMs: number; // Fail if not converged within this time
}

export interface NoDataLossAssertion {
  kind: 'no-data-loss';
  nodeIds: string[];
}

export interface NoUnauthorizedAssertion {
  kind: 'no-unauthorized';
}

export interface ApprovalHeldAssertion {
  kind: 'approval-held';
  approvalIds: string[];
}

export interface SuspectMarkedAssertion {
  kind: 'suspect-marked';
  deviceIds: string[];
}

export interface UIDetectedAssertion {
  kind: 'ui-degraded';
  nodeIds: string[];
}

export interface CustomAssertion {
  kind: 'custom';
  check: (cut: Cut) => { pass: boolean; reason: string };
}

export type Assertion =
  | ConvergenceTimeAssertion
  | NoDataLossAssertion
  | NoUnauthorizedAssertion
  | ApprovalHeldAssertion
  | SuspectMarkedAssertion
  | UIDetectedAssertion
  | CustomAssertion;

/**
 * Experiment: a scoped, bounded, reproducible test.
 * All fields are required; the schema refuses partial definitions.
 */
export interface ExperimentDefinition {
  id: string; // Unique within the workspace, e.g., 'exp-partition-heal-001'
  title: string; // Human-readable name
  description: string; // What is being tested
  environment: 'sim' | 'rig' | 'linux-tc'; // Where it runs
  scope: {
    nodeIds: string[]; // Which nodes are in lab mode
    assetIds?: string[]; // Optional: restrict to these assets
    workspaceId?: string; // Optional: restrict to this workspace
  };
  faults: Fault[]; // Faults to inject
  assertions: Assertion[]; // Properties to verify
  maxDurationMs: number; // Watchdog timer (safety bound)
  seed?: number; // For reproducibility in sim (optional)
  rollback?: {
    restoreBaseline: boolean; // Require verification that baseline is restored
    restoreTimeoutMs?: number; // How long to wait for restoration (default 10s)
  };
  approvalRequired: 'lab-only' | 't2' | 't3'; // R1: require approval gate
}

/**
 * Experiment state machine (R1, design)
 * Defined → Armed (validation, lab mode check) → Running → Restoring → Verified/Failed → Reported
 */
export type ExperimentState =
  | 'defined'
  | 'armed'
  | 'running'
  | 'restoring'
  | 'verified'
  | 'failed'
  | 'reported'
  | 'aborted';

/**
 * Assertion result: recorded, never fabricated.
 */
export interface AssertionResult {
  id: string;
  kind: AssertionKind;
  pass: boolean;
  reason: string;
  detailsJson?: Record<string, unknown>;
  recordedAtMs: number;
}

/**
 * Experiment run record: produced by the runner, input to the report generator.
 */
export interface ExperimentRun {
  id: string;
  definition: ExperimentDefinition;
  state: ExperimentState;
  startedAtMs: number;
  endedAtMs?: number;
  abortedAtMs?: number;
  restoreStartedAtMs?: number;
  restoreCompletedAtMs?: number;
  assertionResults: AssertionResult[];
  faultInjectionLog: {
    faultId: string;
    appliedAtMs: number;
    removedAtMs?: number;
    error?: string;
  }[];
  observedEvents: {
    nodeId: string;
    eventId: string;
    witnessedAtMs: number;
    status: 'valid' | 'invalid' | 'conflicted';
  }[];
  nodeStates: {
    nodeId: string;
    stateHashBefore: string;
    stateHashAfter?: string;
    convergedAtMs?: number;
  }[];
  failureReason?: string; // If state is 'failed' or 'aborted'
}

/**
 * Report: generated from ExperimentRun, containing only recorded results.
 * No speculation, no hardcoded success metrics.
 */
export interface ExperimentReport {
  id: string;
  experimentId: string;
  title: string;
  runId: string;
  generatedAtMs: number;
  summary: {
    pass: boolean;
    faultCount: number;
    assertionCount: number;
    assertionsPassed: number;
    convergenceTimeMs?: number;
    recoveryTimeMs?: number;
  };
  assertions: AssertionResult[];
  faultTimeline: {
    timestamp: string;
    faultId: string;
    event: 'injected' | 'removed' | 'failed';
    detail?: string;
  }[];
  eventStream: {
    nodeId: string;
    timestamp: string;
    eventId: string;
    status: string;
  }[];
  topology: {
    nodeCount: number;
    partitionCount?: number;
    nodeIds: string[];
  };
  markdown: string; // Human-readable report text
  json: Record<string, unknown>; // Structured results for machines
}

/**
 * Scenario: a pre-built experiment template.
 * Scenarios are instantiated with scope and then run.
 */
export interface Scenario {
  id: string;
  name: string;
  description: string;
  createExperiment: (scope: {
    nodeIds: string[];
    assetIds?: string[];
    workspaceId?: string;
  }) => ExperimentDefinition;
}
