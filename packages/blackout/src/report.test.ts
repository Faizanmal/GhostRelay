/**
 * Blackout Labs: Report Generation Tests
 *
 * Verifies that reports are generated from recorded results (R3, R4).
 * No fabricated metrics or hardcoded success.
 */

import { describe, it, expect } from 'vitest';
import { generateReport, reportToJSON, reportToMarkdown } from './report/index.js';
import type { ExperimentRun } from './definition/types.js';

describe('Report Generation', () => {
  function createSampleRun(): ExperimentRun {
    return {
      id: 'run-001',
      definition: {
        id: 'exp-001',
        title: 'Test Experiment',
        description: 'Test',
        environment: 'sim',
        scope: { nodeIds: ['node-a', 'node-b'] },
        faults: [
          {
            kind: 'delay',
            nodeIds: ['node-a'],
            minMs: 100,
            maxMs: 500,
          },
        ],
        assertions: [
          {
            kind: 'convergence-time',
            maxMs: 5000,
          },
        ],
        maxDurationMs: 30000,
        approvalRequired: 'lab-only',
      },
      state: 'verified',
      startedAtMs: 1000,
      endedAtMs: 15000,
      restoreStartedAtMs: 10000,
      restoreCompletedAtMs: 12000,
      assertionResults: [
        {
          id: 'assert-001',
          kind: 'convergence-time',
          pass: true,
          reason: 'Converged in 3000ms',
          recordedAtMs: 14000,
          detailsJson: { convergenceMs: 3000, maxMs: 5000 },
        },
      ],
      faultInjectionLog: [
        {
          faultId: 'fault-001',
          appliedAtMs: 1100,
          removedAtMs: 10000,
        },
      ],
      observedEvents: [
        {
          nodeId: 'node-a',
          eventId: 'e1',
          status: 'valid',
          witnessedAtMs: 2000,
        },
        {
          nodeId: 'node-b',
          eventId: 'e1',
          status: 'valid',
          witnessedAtMs: 5000,
        },
      ],
      nodeStates: [
        {
          nodeId: 'node-a',
          stateHashBefore: 'hash-a-0',
          stateHashAfter: 'hash-a-1',
          convergedAtMs: 3000,
        },
        {
          nodeId: 'node-b',
          stateHashBefore: 'hash-b-0',
          stateHashAfter: 'hash-b-1',
          convergedAtMs: 3000,
        },
      ],
    };
  }

  it('generates a report from a run', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    expect(report).toBeDefined();
    expect(report.experimentId).toBe('exp-001');
    expect(report.summary.pass).toBe(true);
    expect(report.summary.assertionsPassed).toBe(1);
    expect(report.summary.convergenceTimeMs).toBe(3000);
  });

  it('records only actual results (no fabrication)', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    // The report should reflect the actual run, not invented metrics
    expect(report.summary.assertionCount).toBe(1);
    expect(report.summary.assertionsPassed).toBe(1);
    expect(report.assertions[0].pass).toBe(true);
  });

  it('generates fault timeline', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    expect(report.faultTimeline.length).toBeGreaterThan(0);
    expect(report.faultTimeline[0].event).toBe('injected');
  });

  it('includes event stream', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    expect(report.eventStream.length).toBe(2);
    expect(report.eventStream[0].nodeId).toBe('node-a');
  });

  it('includes topology info', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    expect(report.topology.nodeCount).toBe(2);
    expect(report.topology.nodeIds).toContain('node-a');
    expect(report.topology.nodeIds).toContain('node-b');
  });

  it('serializes to JSON', () => {
    const run = createSampleRun();
    const report = generateReport(run);
    const json = reportToJSON(report);

    expect(typeof json).toBe('string');
    const parsed = JSON.parse(json);
    expect(parsed.experimentId).toBe('exp-001');
  });

  it('serializes to Markdown', () => {
    const run = createSampleRun();
    const report = generateReport(run);
    const md = reportToMarkdown(report);

    expect(md).toContain('Test Experiment');
    expect(md).toContain('PASS');
    expect(md).toContain('convergence-time');
  });

  it('marks failed experiments', () => {
    const failedRun = createSampleRun();
    failedRun.assertionResults[0].pass = false;

    const report = generateReport(failedRun);

    expect(report.summary.pass).toBe(false);
    const md = reportToMarkdown(report);
    expect(md).toContain('FAIL');
  });

  it('calculates recovery time', () => {
    const run = createSampleRun();
    const report = generateReport(run);

    expect(report.summary.recoveryTimeMs).toBe(2000); // 12000 - 10000
  });

  it('notes missing convergence', () => {
    const run = createSampleRun();
    run.nodeStates.forEach((ns) => {
      ns.convergedAtMs = undefined;
    });

    const report = generateReport(run);

    expect(report.summary.convergenceTimeMs).toBeUndefined();
  });
});
