/**
 * Blackout Labs: Report Generator
 *
 * Requirement R3, R4: Generate reports from recorded results only (never fabricated).
 * Reports contain assertions, fault timeline, event stream, topology and topology.
 */

import type { ExperimentRun, ExperimentReport } from "../definition/types";
import { countPassedAssertions, allAssertionsPassed } from "../assertions/index";

/**
 * Generate a report from an experiment run.
 * Only recorded results; no speculation or hardcoded success metrics.
 */
export function generateReport(run: ExperimentRun): ExperimentReport {
  const convergenceTimeMs = run.nodeStates.find(
    (ns) => ns.convergedAtMs !== undefined,
  )?.convergedAtMs;
  const recoveryTimeMs = run.restoreCompletedAtMs
    ? run.restoreCompletedAtMs - (run.restoreStartedAtMs ?? 0)
    : undefined;

  const faultTimeline: {
    timestamp: string;
    faultId: string;
    event: "injected" | "removed" | "failed";
    detail?: string | undefined;
  }[] = run.faultInjectionLog.map((log) => ({
    timestamp: new Date(log.appliedAtMs).toISOString(),
    faultId: log.faultId,
    event: "injected" as const,
    ...(log.error && { detail: log.error }),
  }));

  // Add removal events
  for (const log of run.faultInjectionLog) {
    if (log.removedAtMs) {
      faultTimeline.push({
        timestamp: new Date(log.removedAtMs).toISOString(),
        faultId: log.faultId,
        event: "removed",
      });
    }
  }

  const eventStream = run.observedEvents.map((obs) => ({
    nodeId: obs.nodeId,
    timestamp: new Date(obs.witnessedAtMs).toISOString(),
    eventId: obs.eventId,
    status: obs.status,
  }));

  // A run passes only if restoration was verified and every recorded assertion passed. Runs that were
  // aborted, failed restoration or never reached restore are reported as FAIL even with passing assertions.
  const restorationOk = ["verified", "reported"].includes(run.state);
  const pass = restorationOk && allAssertionsPassed(run);
  const passedCount = countPassedAssertions(run);

  const markdown = generateMarkdown(run, pass, passedCount, convergenceTimeMs, recoveryTimeMs);
  const json = {
    experimentId: run.definition.id,
    runId: run.id,
    pass,
    assertionsPassed: passedCount,
    assertionsTotal: run.assertionResults.length,
    convergenceTimeMs,
    recoveryTimeMs,
    faultCount: run.definition.faults.length,
    eventCount: run.observedEvents.length,
    nodeCount: run.definition.scope.nodeIds.length,
  };

  const report: ExperimentReport = {
    id: `report-${run.id}`,
    experimentId: run.definition.id,
    title: run.definition.title,
    runId: run.id,
    generatedAtMs: Date.now(),
    summary: {
      pass,
      faultCount: run.definition.faults.length,
      assertionCount: run.assertionResults.length,
      assertionsPassed: passedCount,
      ...(convergenceTimeMs !== undefined && { convergenceTimeMs }),
      ...(recoveryTimeMs !== undefined && { recoveryTimeMs }),
    },
    assertions: run.assertionResults,
    faultTimeline,
    eventStream,
    topology: {
      nodeCount: run.definition.scope.nodeIds.length,
      nodeIds: run.definition.scope.nodeIds,
      partitionCount: run.definition.faults.filter((f) => f.kind === "partition").length,
    },
    markdown,
    json,
  };

  return report;
}

function generateMarkdown(
  run: ExperimentRun,
  pass: boolean,
  passedCount: number,
  convergenceTimeMs: number | undefined,
  recoveryTimeMs: number | undefined,
): string {
  const status = pass ? "✓ PASS" : "✗ FAIL";
  const lines: string[] = [];

  lines.push(`# Experiment Report: ${run.definition.title}`);
  lines.push("");
  lines.push(`**Status:** ${status}`);
  lines.push(`**Generated:** ${new Date(Date.now()).toISOString()}`);
  lines.push("");

  lines.push("## Summary");
  lines.push(
    `- **Result:** ${pass ? "All assertions passed" : `${passedCount}/${run.assertionResults.length} assertions passed`}`,
  );
  lines.push(`- **Faults injected:** ${run.definition.faults.length}`);
  lines.push(`- **Nodes in scope:** ${run.definition.scope.nodeIds.length}`);

  if (convergenceTimeMs !== undefined) {
    lines.push(`- **Convergence time:** ${convergenceTimeMs}ms`);
  }

  if (recoveryTimeMs !== undefined) {
    lines.push(`- **Recovery time:** ${recoveryTimeMs}ms`);
  }

  lines.push("");

  lines.push("## Faults");
  for (const fault of run.definition.faults) {
    lines.push(`- **${fault.kind}**`);
    if ("nodeIds" in fault) {
      lines.push(`  - Nodes: ${fault.nodeIds.join(", ")}`);
    }
    if ("blocked" in fault) {
      lines.push(`  - Partitions: ${fault.blocked.map((b) => `${b.from}→${b.to}`).join(", ")}`);
    }
  }

  lines.push("");

  lines.push("## Assertions");
  for (const result of run.assertionResults) {
    const icon = result.pass ? "✓" : "✗";
    lines.push(`- ${icon} **${result.kind}**: ${result.reason}`);
  }

  lines.push("");

  lines.push("## Timeline");
  for (const entry of run.faultInjectionLog) {
    lines.push(`- **${new Date(entry.appliedAtMs).toISOString()}**: Injected ${entry.faultId}`);
    if (entry.removedAtMs) {
      lines.push(`- **${new Date(entry.removedAtMs).toISOString()}**: Removed ${entry.faultId}`);
    }
  }

  lines.push("");
  lines.push("*Report generated from recorded results only.*");

  return lines.join("\n");
}

/**
 * Serialize a report to JSON.
 */
export function reportToJSON(report: ExperimentReport): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Serialize a report to markdown.
 */
export function reportToMarkdown(report: ExperimentReport): string {
  return report.markdown;
}
