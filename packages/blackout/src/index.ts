/**
 * Blackout Labs: Controlled Resilience and Chaos Testing
 *
 * GhostRelay's integrated testing environment for validating resilience properties.
 * Requirement: ADR 0030
 *
 * Safe, scoped, reproducible experiments with fault injection, property assertions,
 * and deterministic reports generated from recorded results.
 */

// Definition module
export type {
  FaultKind,
  Fault,
  PartitionFault,
  DelayFault,
  DropFault,
  DuplicateFault,
  ReorderFault,
  CorruptFault,
  ClockSkewFault,
  InferenceDownFault,
  StorageSlowFault,
  TwinSensorLossFault,
  AssertionKind,
  Assertion,
  ConvergenceTimeAssertion,
  NoDataLossAssertion,
  NoUnauthorizedAssertion,
  ApprovalHeldAssertion,
  SuspectMarkedAssertion,
  UIDetectedAssertion,
  CustomAssertion,
  ExperimentDefinition,
  ExperimentState,
  AssertionResult,
  ExperimentRun,
  ExperimentReport,
  Scenario,
} from "./definition/index.js";

export { validateExperiment, isLabMode, isComplete } from "./definition/index.js";

// Faults module
export {
  createFaultInjector,
  isPartitioned,
  applyFault,
  removeFault,
  clearAllFaults,
  getActiveFaults,
} from "./faults/index.js";
export type { FaultInjector } from "./faults/index.js";

// Assertions module
export {
  evaluateAssertion,
  allAssertionsPassed,
  countPassedAssertions,
} from "./assertions/index.js";

// Runner module
export { ExperimentRunner, createExperimentRunner } from "./runner/index.js";

// Report module
export { generateReport, reportToJSON, reportToMarkdown } from "./report/index.js";

// Scenarios module
export {
  sitePartitionAndHeal,
  flappingLink,
  clockSkewScenario,
  inferenceDownScenario,
  duplicateReorderStorm,
  twinSensorLoss,
  revokedDeviceDuringPartition,
  builtInScenarios,
  getScenario,
  listScenarios,
} from "./scenarios/index.js";
