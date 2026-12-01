/**
 * Blackout Labs: Fault Injection Adapters
 *
 * Requirement R2: Faults run only on nodes in lab mode, applied through decorators on ports.
 * In-flight only: no stored data is ever corrupted. Fault state is held in memory (fail-safe).
 */

import type {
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
} from '../definition/types.js';

/**
 * FaultInjector: applies faults to in-flight data without mutating storage.
 * Used by decorators on transport and clock ports.
 */
export interface FaultInjector {
  nodeId: string;
  activeFaults: Map<string, Fault>;
  seed: number;

  // Transport faults
  injectDelay(frame: Uint8Array, delayMs: number): Promise<Uint8Array>;
  injectDrop(frame: Uint8Array, rate: number): Uint8Array | null;
  injectDuplicate(frame: Uint8Array, rate: number): Uint8Array[];
  injectReorder(
    frames: Uint8Array[],
    maxDelayMs: number
  ): { frame: Uint8Array; delayMs: number }[];
  injectCorrupt(frame: Uint8Array, rate: number): Uint8Array;

  // Clock faults
  injectClockSkew(nowMs: number, skewMs: number): number;

  // Model faults
  canInferenceRun(providers?: string[]): boolean;

  // Twin faults
  getTwinSensorLossList(): string[];
}

/**
 * Create a fault injector for a node.
 */
export function createFaultInjector(nodeId: string, seed = 0): FaultInjector {
  let rng = seed;

  // Deterministic PRNG for reproducibility
  function next(): number {
    rng = (rng * 1103515245 + 12345) & 0x7fffffff;
    return rng / 0x7fffffff;
  }

  const injector: FaultInjector = {
    nodeId,
    activeFaults: new Map(),
    seed,

    injectDelay: async (frame: Uint8Array, delayMs: number) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return frame;
    },

    injectDrop: (frame: Uint8Array, rate: number) => {
      return next() < rate ? null : frame;
    },

    injectDuplicate: (frame: Uint8Array, rate: number) => {
      const copies = next() < rate ? [frame, new Uint8Array(frame)] : [frame];
      return copies;
    },

    injectReorder: (frames: Uint8Array[], maxDelayMs: number) => {
      return frames.map((frame) => ({
        frame,
        delayMs: Math.floor(next() * maxDelayMs),
      }));
    },

    injectCorrupt: (frame: Uint8Array, rate: number) => {
      const corrupted = new Uint8Array(frame);
      for (let i = 0; i < corrupted.length; i++) {
        if (next() < rate) {
          // biome-ignore lint/style/noNonNullAssertion: we know corrupted[i] exists
          corrupted[i] = (corrupted[i]! ^ (1 << Math.floor(next() * 8))) & 0xff;
        }
      }
      return corrupted;
    },

    injectClockSkew: (nowMs: number, skewMs: number) => nowMs + skewMs,

    canInferenceRun: (providers?: string[]) => {
      const inferenceDown = Array.from(injector.activeFaults.values()).find(
        (f) => f.kind === 'inference-down'
      ) as InferenceDownFault | undefined;

      if (!inferenceDown) return true;
      if (!providers || providers.length === 0) return false;

      if (!inferenceDown.providers || inferenceDown.providers.length === 0) {
        return false; // All providers down
      }

      return !providers.some((p) => inferenceDown.providers?.includes(p));
    },

    getTwinSensorLossList: () => {
      const sensorLoss = Array.from(injector.activeFaults.values()).find(
        (f) => f.kind === 'twin-sensor-loss'
      ) as TwinSensorLossFault | undefined;

      return sensorLoss?.sensorIds ?? [];
    },
  };

  return injector;
}

/**
 * Partition detector: check if two nodes can reach each other given a partition fault.
 */
export function isPartitioned(
  fromNodeId: string,
  toNodeId: string,
  partitionFault: PartitionFault | undefined
): boolean {
  if (!partitionFault) return false;
  return partitionFault.blocked.some((b) => b.from === fromNodeId && b.to === toNodeId);
}

/**
 * Apply a fault to an injector. Faults are stored in memory.
 */
export function applyFault(injector: FaultInjector, fault: Fault): string {
  let faultId = `${fault.kind}-${Date.now()}`;
  
  // Ensure unique IDs even for faults applied in the same millisecond
  let counter = 0;
  while (injector.activeFaults.has(faultId)) {
    counter++;
    faultId = `${fault.kind}-${Date.now()}-${counter}`;
  }
  
  injector.activeFaults.set(faultId, fault);
  return faultId;
}

/**
 * Remove a fault (identified by id). Returns true if removed, false if not found.
 */
export function removeFault(injector: FaultInjector, faultId: string): boolean {
  return injector.activeFaults.delete(faultId);
}

/**
 * Clear all faults for a node (restoration verification).
 */
export function clearAllFaults(injector: FaultInjector): void {
  injector.activeFaults.clear();
}

/**
 * Get active faults for a node.
 */
export function getActiveFaults(injector: FaultInjector): Fault[] {
  return Array.from(injector.activeFaults.values());
}
