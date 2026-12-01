/**
 * Blackout Labs: Scenario Tests
 *
 * Verifies the built-in scenarios (R5).
 */

import { describe, it, expect } from 'vitest';
import {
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
} from './scenarios/index.js';

describe('Scenarios', () => {
  const scope = { nodeIds: ['node-a', 'node-b', 'node-c'] };

  it('creates site partition scenario', () => {
    const exp = sitePartitionAndHeal.createExperiment(scope);

    expect(exp.faults).toHaveLength(1);
    expect(exp.faults[0].kind).toBe('partition');
    expect(exp.assertions.length).toBeGreaterThan(0);
  });

  it('creates flapping link scenario', () => {
    const exp = flappingLink.createExperiment(scope);

    expect(exp.faults.length).toBeGreaterThan(0);
    expect(exp.faults.some((f) => f.kind === 'drop')).toBe(true);
  });

  it('creates clock skew scenario', () => {
    const exp = clockSkewScenario.createExperiment(scope);

    expect(exp.faults).toHaveLength(1);
    expect(exp.faults[0].kind).toBe('clock-skew');
  });

  it('creates inference down scenario', () => {
    const exp = inferenceDownScenario.createExperiment(scope);

    expect(exp.faults).toHaveLength(1);
    expect(exp.faults[0].kind).toBe('inference-down');
  });

  it('creates duplicate/reorder storm scenario', () => {
    const exp = duplicateReorderStorm.createExperiment(scope);

    expect(exp.faults.length).toBeGreaterThan(0);
    expect(exp.faults.some((f) => f.kind === 'duplicate')).toBe(true);
  });

  it('creates twin sensor loss scenario', () => {
    const exp = twinSensorLoss.createExperiment(scope);

    expect(exp.faults).toHaveLength(1);
    expect(exp.faults[0].kind).toBe('twin-sensor-loss');
  });

  it('creates revoked device scenario', () => {
    const exp = revokedDeviceDuringPartition.createExperiment(scope);

    expect(exp.faults).toHaveLength(1);
    expect(exp.faults[0].kind).toBe('partition');
    expect(exp.assertions.some((a) => a.kind === 'suspect-marked')).toBe(true);
  });

  it('has 7 built-in scenarios (R5)', () => {
    expect(builtInScenarios).toHaveLength(7);
  });

  it('lists all scenarios', () => {
    const scenarios = listScenarios();
    expect(scenarios).toHaveLength(7);
  });

  it('retrieves scenario by id', () => {
    const scenario = getScenario('site-partition-heal');
    expect(scenario).toBeDefined();
    expect(scenario?.name).toBe('Site Partition and Heal');
  });

  it('returns undefined for unknown scenario', () => {
    const scenario = getScenario('unknown-scenario');
    expect(scenario).toBeUndefined();
  });

  it('scenarios include assertions', () => {
    const exp = sitePartitionAndHeal.createExperiment(scope);
    expect(exp.assertions.length).toBeGreaterThan(0);
  });

  it('scenarios include faults', () => {
    const exp = flappingLink.createExperiment(scope);
    expect(exp.faults.length).toBeGreaterThan(0);
  });

  it('requires minimum nodes for multi-node scenarios', () => {
    const smallScope = { nodeIds: ['node-a'] };

    expect(() => sitePartitionAndHeal.createExperiment(smallScope)).toThrow();
    expect(() => flappingLink.createExperiment(smallScope)).toThrow();
  });

  it('scenarios have deterministic seeds for reproducibility', () => {
    const exp1 = sitePartitionAndHeal.createExperiment(scope);
    const exp2 = sitePartitionAndHeal.createExperiment(scope);

    // Both should have the same seed
    expect(exp1.seed).toBe(exp2.seed);
  });
});
