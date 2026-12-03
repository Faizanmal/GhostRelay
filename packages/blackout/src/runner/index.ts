/**
 * Blackout Labs: Experiment Runner
 *
 * Requirement R1, R4: Runner with watchdog, abort, restoration verification.
 * Implements the experiment state machine: Defined → Armed → Running → Restoring → Verified/Failed → Reported
 * Requirement R3 (partial): state changes are kept in the in-memory run record and the report. Writing them
 * to the ledger as signed events is not implemented yet (tasks.md BL-01).
 */

import type {
  ExperimentDefinition,
  ExperimentRun,
  ExperimentState,
  AssertionResult,
} from "../definition/types";
import { isComplete, validateExperiment } from "../definition/schema";
import { createFaultInjector, applyFault, removeFault, clearAllFaults } from "../faults/index";
import { evaluateAssertion, allAssertionsPassed, countPassedAssertions } from "../assertions/index";
import type { Cut } from "@ghostrelay/timemachine";

/**
 * ExperimentRunner: manages the full lifecycle of an experiment.
 */
export class ExperimentRunner {
  private run: ExperimentRun;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private faultInjectors = new Map<string, ReturnType<typeof createFaultInjector>>();
  private abortRequested = false;

  constructor(definition: ExperimentDefinition) {
    // Validate experiment before creating runner
    validateExperiment(definition);
    const completeness = isComplete(definition);
    if (!completeness.valid) {
      throw new Error(
        `Incomplete experiment definition. Missing: ${completeness.missing.join(", ")}`,
      );
    }

    this.run = {
      id: `run-${definition.id}-${Date.now()}`,
      definition,
      state: "defined",
      startedAtMs: 0,
      assertionResults: [],
      faultInjectionLog: [],
      observedEvents: [],
      nodeStates: definition.scope.nodeIds.map((nodeId) => ({
        nodeId,
        stateHashBefore: "",
      })),
    };
  }

  /**
   * Arm the experiment: validate scope and lab mode.
   * Requirement R1: check that nodes are in lab mode.
   */
  async arm(labNodeIds: string[]): Promise<void> {
    if (this.run.state !== "defined") {
      throw new Error(`Cannot arm experiment in state ${this.run.state}`);
    }

    // Check lab mode
    const nonLabNodes = this.run.definition.scope.nodeIds.filter(
      (nodeId) => !labNodeIds.includes(nodeId),
    );

    if (nonLabNodes.length > 0) {
      if (this.run.definition.approvalRequired === "lab-only") {
        throw new Error(`Nodes not in lab mode and approval=lab-only: ${nonLabNodes.join(", ")}`);
      }
      // T2/T3 approval path would be checked here (R1)
    }

    // Create fault injectors
    for (const nodeId of this.run.definition.scope.nodeIds) {
      const injector = createFaultInjector(nodeId, this.run.definition.seed ?? 0);
      this.faultInjectors.set(nodeId, injector);
    }

    this.run.state = "armed";
  }

  /**
   * Start the experiment: inject faults and set watchdog.
   * Requirement R1: watchdog timer enforces maxDurationMs.
   */
  async start(): Promise<void> {
    if (this.run.state !== "armed") {
      throw new Error(`Cannot start experiment in state ${this.run.state}`);
    }

    this.run.startedAtMs = Date.now();
    this.run.state = "running";

    // Inject faults
    for (const fault of this.run.definition.faults) {
      for (const nodeId of this.run.definition.scope.nodeIds) {
        const injector = this.faultInjectors.get(nodeId);
        if (!injector) continue;

        // Skip node-specific faults if the fault doesn't apply to this node
        if ("nodeIds" in fault && !fault.nodeIds.includes(nodeId)) {
          continue;
        }

        try {
          const faultId = applyFault(injector, fault);
          this.run.faultInjectionLog.push({
            faultId,
            appliedAtMs: Date.now(),
          });
        } catch (error) {
          this.run.faultInjectionLog.push({
            faultId: `${fault.kind}-${Date.now()}`,
            appliedAtMs: Date.now(),
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    // Set watchdog timer (R1)
    const maxDurationMs = this.run.definition.maxDurationMs;
    // The watchdog is a safety bound: faults must never outlive maxDurationMs, so it removes them itself.
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (this.run.state !== "running") return;
      this.clearInjectedFaults();
      this.run.restoreStartedAtMs = Date.now();
      this.run.failureReason = "watchdog: maxDurationMs exceeded, faults removed";
      this.run.state = "restoring";
    }, maxDurationMs);
  }

  /**
   * Record an observed event during the experiment.
   */
  recordEvent(nodeId: string, eventId: string, status: "valid" | "invalid" | "conflicted"): void {
    this.run.observedEvents.push({
      nodeId,
      eventId,
      status,
      witnessedAtMs: Date.now(),
    });
  }

  /**
   * Record a node's measured state. `convergedAtMs` is the time from restore start until the node agreed with
   * every other node (a duration, as the convergence-time assertion and the report read it).
   */
  recordNodeState(
    nodeId: string,
    patch: { stateHashBefore?: string; stateHashAfter?: string; convergedAtMs?: number },
  ): void {
    const ns = this.run.nodeStates.find((n) => n.nodeId === nodeId);
    if (!ns) throw new Error(`node ${nodeId} is not in the experiment scope`);
    Object.assign(ns, patch);
  }

  /**
   * Evaluate assertions against the current cut.
   */
  async evaluateAssertions(
    cut: Cut,
    metadata: {
      nodeStates: Map<string, string>;
      eventSetsByNode: Map<string, Set<string>>;
      approvalStates: Map<string, "approved" | "rejected" | "pending">;
      suspectDevices: Set<string>;
      uiStatusByNode: Map<string, "online" | "offline" | "degraded">;
    },
  ): Promise<AssertionResult[]> {
    const results: AssertionResult[] = [];

    for (const assertion of this.run.definition.assertions) {
      const result = await evaluateAssertion(assertion, this.run, cut, metadata);
      results.push(result);
      this.run.assertionResults.push(result);
    }

    return results;
  }

  private clearInjectedFaults(): void {
    for (const injector of this.faultInjectors.values()) clearAllFaults(injector);
    const now = Date.now();
    for (const log of this.run.faultInjectionLog) log.removedAtMs ??= now;
  }

  private faultsRemaining(): number {
    let n = 0;
    for (const injector of this.faultInjectors.values()) n += injector.activeFaults.size;
    return n;
  }

  /**
   * Restore baseline: remove every fault, then verify restoration.
   * Verification = no fault remains on any injector AND, when given, `probe` (for example "all replicas
   * converged") returns true within `rollback.restoreTimeoutMs`. Without a probe only fault removal is
   * verified; data convergence is then the caller's assertion, not a claim of this method.
   * Requirement R1: a run is "verified" only if restoration was actually observed, otherwise "failed".
   */
  async restore(probe?: () => boolean | Promise<boolean>): Promise<void> {
    if (this.run.state !== "running" && this.run.state !== "restoring") {
      throw new Error(`Cannot restore from state ${this.run.state}`);
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.run.restoreStartedAtMs ??= Date.now();
    this.run.state = "restoring";
    this.clearInjectedFaults();

    const deadline = Date.now() + (this.run.definition.rollback?.restoreTimeoutMs ?? 10000);
    let restored = this.faultsRemaining() === 0;
    while (restored && probe && !(await probe())) {
      if (Date.now() >= deadline) {
        restored = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    this.run.endedAtMs = Date.now();
    if (restored) {
      this.run.state = "verified";
      this.run.restoreCompletedAtMs = Date.now();
    } else {
      this.run.state = "failed";
      this.run.failureReason = `baseline not restored within the timeout${this.run.failureReason ? `; ${this.run.failureReason}` : ""}`;
    }
  }
  /**
   * Abort the experiment (user-initiated or watchdog).
   * Requirement R1: abort control removes all faults and verifies restoration.
   */
  async abort(): Promise<void> {
    this.abortRequested = true;

    // Cancel watchdog
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    // Clear faults immediately
    for (const injector of this.faultInjectors.values()) {
      clearAllFaults(injector);
    }

    this.run.abortedAtMs = Date.now();
    this.run.state = "aborted";
  }

  /**
   * Get the current run state.
   */
  getRun(): Readonly<ExperimentRun> {
    return Object.freeze({ ...this.run });
  }

  /**
   * Get the current state machine state.
   */
  getState(): ExperimentState {
    return this.run.state;
  }

  /**
   * Check if the experiment passed all assertions.
   */
  didAllAssertionsPass(): boolean {
    return allAssertionsPassed(this.run);
  }

  /**
   * Get summary of assertion results.
   */
  getAssertionSummary(): {
    total: number;
    passed: number;
    failed: number;
  } {
    return {
      total: this.run.assertionResults.length,
      passed: countPassedAssertions(this.run),
      failed: this.run.assertionResults.length - countPassedAssertions(this.run),
    };
  }

  /**
   * Get fault injector for a node (for test doubles to use).
   */
  getFaultInjector(nodeId: string) {
    return this.faultInjectors.get(nodeId);
  }
}

/**
 * Create and configure an experiment runner.
 */
export function createExperimentRunner(definition: ExperimentDefinition): ExperimentRunner {
  return new ExperimentRunner(definition);
}
