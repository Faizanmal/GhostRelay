/**
 * Blackout Labs: fault-injecting transport decorator (spec BL-03, requirement R2).
 *
 * Wraps one end of any RelayNet link (structurally typed, so this module depends only on the published
 * `Link` shape) and applies the faults currently active on the sending node's `FaultInjector`. Faults act on
 * frames in flight only: nothing stored is touched, and removing the faults restores the link at once.
 */
import type { Fault, PartitionFault } from "../definition/types";
import { isPartitioned, type FaultInjector } from "../faults/index";

/** Same shape as `Link` in @ghostrelay/relaynet. */
export interface LinkLike {
  send(bytes: Uint8Array): void;
  bufferedAmount(): number;
  close(reason?: string): void;
  onMessage: ((bytes: Uint8Array) => void) | null;
  onClose: ((reason: string) => void) | null;
}

export interface LinkFaultStats {
  sent: number;
  partitioned: number;
  dropped: number;
  duplicated: number;
  corrupted: number;
  delayed: number;
}

export const emptyStats = (): LinkFaultStats => ({
  sent: 0,
  partitioned: 0,
  dropped: 0,
  duplicated: 0,
  corrupted: 0,
  delayed: 0,
});

const appliesTo = (fault: Fault, nodeId: string): boolean =>
  !("nodeIds" in fault) || fault.nodeIds.includes(nodeId);

/**
 * Decorate the end of a link that `from` uses to send to `to`. Receiving is untouched (the peer's own
 * decorated end governs the reverse direction).
 */
export function faultyLink(
  inner: LinkLike,
  from: string,
  to: string,
  injector: FaultInjector,
  stats: LinkFaultStats,
): LinkLike {
  const outer: LinkLike = {
    onMessage: null,
    onClose: null,
    bufferedAmount: () => inner.bufferedAmount(),
    close: (reason) => {
      inner.close(reason);
    },
    send(bytes) {
      stats.sent++;
      const active = [...injector.activeFaults.values()].filter((f) => appliesTo(f, from));
      const partition = active.find((f): f is PartitionFault => f.kind === "partition");
      if (isPartitioned(from, to, partition)) {
        stats.partitioned++;
        return;
      }
      let frames: Uint8Array[] = [bytes];
      let delayMs = 0;
      for (const fault of active) {
        if (fault.kind === "drop") {
          frames = frames.filter((fr) => injector.injectDrop(fr, fault.rate) !== null);
          if (frames.length === 0) {
            stats.dropped++;
            return;
          }
        } else if (fault.kind === "duplicate") {
          const next = frames.flatMap((fr) => injector.injectDuplicate(fr, fault.rate));
          stats.duplicated += next.length - frames.length;
          frames = next;
        } else if (fault.kind === "corrupt") {
          frames = frames.map((fr) => {
            const out = injector.injectCorrupt(fr, fault.rate);
            if (out.some((b, i) => b !== fr[i])) stats.corrupted++;
            return out;
          });
        } else if (fault.kind === "delay") {
          delayMs +=
            fault.minMs +
            (injector.injectReorder([bytes], fault.maxMs - fault.minMs)[0]?.delayMs ?? 0);
        } else if (fault.kind === "reorder") {
          delayMs += injector.injectReorder([bytes], fault.maxDelayMs)[0]?.delayMs ?? 0;
        }
      }
      for (const fr of frames) {
        if (delayMs > 0) {
          stats.delayed++;
          setTimeout(() => {
            try {
              inner.send(fr);
            } catch {
              // The link closed while the frame was delayed: the frame is lost, as on a real network.
            }
          }, delayMs);
        } else {
          inner.send(fr);
        }
      }
    },
  };
  inner.onMessage = (b) => outer.onMessage?.(b);
  inner.onClose = (r) => outer.onClose?.(r);
  return outer;
}
