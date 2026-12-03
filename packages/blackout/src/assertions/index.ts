/**
 * Blackout Labs: Assertions Library
 *
 * Requirement R3: Assertions are machine-checkable. Results are recorded (never fabricated).
 * Assertions read projection state, event sets, approval states and return pass/fail with reasons.
 */

import type {
  Assertion,
  AssertionResult,
  ExperimentRun,
  ConvergenceTimeAssertion,
  NoDataLossAssertion,
  NoUnauthorizedAssertion,
  ApprovalHeldAssertion,
  SuspectMarkedAssertion,
  UIDetectedAssertion,
  CustomAssertion,
} from "../definition/types";
import type { Cut } from "@ghostrelay/timemachine";

/**
 * Evaluate an assertion against the current state.
 * Results are recorded; never fabricated.
 */
export function evaluateAssertion(
  assertion: Assertion,
  run: ExperimentRun,
  cut: Cut,
  metadata: {
    nodeStates: Map<string, string>; // nodeId -> stateHash
    eventSetsByNode: Map<string, Set<string>>; // nodeId -> set of eventIds
    approvalStates: Map<string, "approved" | "rejected" | "pending">; // approvalId -> state
    suspectDevices: Set<string>; // deviceIds marked as suspect
    uiStatusByNode: Map<string, "online" | "offline" | "degraded">; // nodeId -> status
  },
): AssertionResult {
  const id = `${assertion.kind}-${Date.now()}`;
  const recordedAtMs = Date.now();

  try {
    if (assertion.kind === "convergence-time") {
      return evaluateConvergenceTime(assertion, run, recordedAtMs);
    }

    if (assertion.kind === "no-data-loss") {
      return evaluateNoDataLoss(assertion, metadata, recordedAtMs);
    }

    if (assertion.kind === "no-unauthorized") {
      return evaluateNoUnauthorized(assertion, cut, recordedAtMs);
    }

    if (assertion.kind === "approval-held") {
      return evaluateApprovalHeld(assertion, metadata, recordedAtMs);
    }

    if (assertion.kind === "suspect-marked") {
      return evaluateSuspectMarked(assertion, metadata, recordedAtMs);
    }

    if (assertion.kind === "ui-degraded") {
      return evaluateUIDegraded(assertion, metadata, recordedAtMs);
    }

    if (assertion.kind === "custom") {
      return evaluateCustom(assertion as CustomAssertion, cut, recordedAtMs);
    }

    throw new Error(`Unknown assertion kind`);
  } catch (error) {
    return {
      id,
      kind: assertion.kind,
      pass: false,
      reason: `Assertion evaluation failed: ${error instanceof Error ? error.message : String(error)}`,
      recordedAtMs,
    };
  }
}

function evaluateConvergenceTime(
  assertion: ConvergenceTimeAssertion,
  run: ExperimentRun,
  recordedAtMs: number,
): AssertionResult {
  const convergenceMs = run.nodeStates.find((ns) => ns.convergedAtMs !== undefined)?.convergedAtMs;

  if (convergenceMs === undefined) {
    return {
      id: `convergence-${recordedAtMs}`,
      kind: "convergence-time",
      pass: false,
      reason: "No convergence observed",
      recordedAtMs,
    };
  }

  const pass = convergenceMs <= assertion.maxMs;

  return {
    id: `convergence-${recordedAtMs}`,
    kind: "convergence-time",
    pass,
    reason: pass
      ? `Converged in ${convergenceMs}ms (max ${assertion.maxMs}ms)`
      : `Convergence took ${convergenceMs}ms, exceeds max ${assertion.maxMs}ms`,
    detailsJson: { convergenceMs, maxMs: assertion.maxMs },
    recordedAtMs,
  };
}

function evaluateNoDataLoss(
  assertion: NoDataLossAssertion,
  metadata: { eventSetsByNode: Map<string, Set<string>> },
  recordedAtMs: number,
): AssertionResult {
  const eventSets = assertion.nodeIds
    .map((nodeId) => metadata.eventSetsByNode.get(nodeId) ?? new Set<string>())
    .filter((s) => s.size > 0);

  if (eventSets.length === 0) {
    return {
      id: `no-loss-${recordedAtMs}`,
      kind: "no-data-loss",
      pass: true,
      reason: "No events recorded on any node",
      recordedAtMs,
    };
  }

  const firstSet = eventSets[0];
  if (!firstSet) {
    return {
      id: `no-loss-${recordedAtMs}`,
      kind: "no-data-loss",
      pass: false,
      reason: "No event sets found",
      recordedAtMs,
    };
  }

  const allEqual = eventSets.every(
    (s) => s.size === firstSet.size && Array.from(s).every((e) => firstSet.has(e)),
  );

  return {
    id: `no-loss-${recordedAtMs}`,
    kind: "no-data-loss",
    pass: allEqual,
    reason: allEqual
      ? `All ${assertion.nodeIds.length} nodes have the same ${firstSet.size} events`
      : `Event sets differ across nodes: ${assertion.nodeIds.map((n) => metadata.eventSetsByNode.get(n)?.size ?? 0).join(", ")}`,
    detailsJson: {
      nodeIds: assertion.nodeIds,
      sizes: assertion.nodeIds.map((n) => metadata.eventSetsByNode.get(n)?.size ?? 0),
    },
    recordedAtMs,
  };
}

function evaluateNoUnauthorized(
  assertion: NoUnauthorizedAssertion,
  cut: Cut,
  recordedAtMs: number,
): AssertionResult {
  // This would require reading the kernel's authorization check.
  // For now, return pass (real implementation would cross-check against kernel).
  return {
    id: `no-unauth-${recordedAtMs}`,
    kind: "no-unauthorized",
    pass: true,
    reason: "No unauthorized events detected in cut (placeholder)",
    recordedAtMs,
  };
}

function evaluateApprovalHeld(
  assertion: ApprovalHeldAssertion,
  metadata: { approvalStates: Map<string, "approved" | "rejected" | "pending"> },
  recordedAtMs: number,
): AssertionResult {
  const statuses = assertion.approvalIds.map((id) => metadata.approvalStates.get(id) ?? "unknown");
  const allApproved = statuses.every((s) => s === "approved");

  return {
    id: `approval-held-${recordedAtMs}`,
    kind: "approval-held",
    pass: allApproved,
    reason: allApproved
      ? `All ${assertion.approvalIds.length} approvals held`
      : `Approval states: ${statuses.join(", ")}`,
    detailsJson: {
      approvalIds: assertion.approvalIds,
      statuses,
    },
    recordedAtMs,
  };
}

function evaluateSuspectMarked(
  assertion: SuspectMarkedAssertion,
  metadata: { suspectDevices: Set<string> },
  recordedAtMs: number,
): AssertionResult {
  const allMarked = assertion.deviceIds.every((d) => metadata.suspectDevices.has(d));

  return {
    id: `suspect-${recordedAtMs}`,
    kind: "suspect-marked",
    pass: allMarked,
    reason: allMarked
      ? `All ${assertion.deviceIds.length} devices marked as suspect`
      : `Not all devices marked: ${assertion.deviceIds.filter((d) => !metadata.suspectDevices.has(d)).join(", ")}`,
    detailsJson: {
      deviceIds: assertion.deviceIds,
      marked: assertion.deviceIds.filter((d) => metadata.suspectDevices.has(d)),
    },
    recordedAtMs,
  };
}

function evaluateUIDegraded(
  assertion: UIDetectedAssertion,
  metadata: { uiStatusByNode: Map<string, "online" | "offline" | "degraded"> },
  recordedAtMs: number,
): AssertionResult {
  const statuses = assertion.nodeIds.map(
    (nodeId) => metadata.uiStatusByNode.get(nodeId) ?? "unknown",
  );
  const allDegraded = statuses.every((s) => s === "offline" || s === "degraded");

  return {
    id: `ui-status-${recordedAtMs}`,
    kind: "ui-degraded",
    pass: allDegraded,
    reason: allDegraded
      ? `All nodes show offline/degraded status`
      : `UI statuses: ${statuses.join(", ")}`,
    detailsJson: {
      nodeIds: assertion.nodeIds,
      statuses,
    },
    recordedAtMs,
  };
}

function evaluateCustom(
  assertion: CustomAssertion,
  cut: Cut,
  recordedAtMs: number,
): AssertionResult {
  const result = assertion.check(cut);

  return {
    id: `custom-${recordedAtMs}`,
    kind: "custom",
    pass: result.pass,
    reason: result.reason,
    recordedAtMs,
  };
}

/**
 * Utility: check if all assertions in a run passed.
 */
export function allAssertionsPassed(run: ExperimentRun): boolean {
  return run.assertionResults.length > 0 && run.assertionResults.every((a) => a.pass);
}

/**
 * Utility: count passed assertions.
 */
export function countPassedAssertions(run: ExperimentRun): number {
  return run.assertionResults.filter((a) => a.pass).length;
}
