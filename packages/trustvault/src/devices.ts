/**
 * Device trust inspection and revocation reconciliation over a local ledger.
 *
 * Inspection lists every device that signed or was named in an identity event, with its trust status, roles,
 * fingerprint, activity counts and ledger verdicts. Reconciliation runs after sync: for every removal it lists
 * the removed device's events that were accepted but are concurrent with the removal (ledger status SUSPECT),
 * grouped by the aggregates they touched, so an operator can review them. The ledger never deletes these events;
 * SUSPECT events are excluded from projections (deny-overrides, ADR 0007).
 */
import { asText, type Kernel, type SignedEvent } from "@ghostrelay/kernel/core";
import { keyFingerprint } from "./spec";
import { deriveTrust } from "./trust";

export interface DeviceInspection {
  kid: string;
  fingerprint: string;
  actor: string;
  roles: string[];
  status: "anchor" | "admitted" | "removed" | "unknown";
  admittedBy: string | null;
  removals: { id: string; by: string; reason: string }[];
  rotatedTo: string | null;
  rotatedFrom: string | null;
  equivocated: boolean;
  events: { total: number; valid: number; suspect: number };
  firstSeq: number | null;
  headSeq: number | null;
  /** Advisory device clock of the latest event (ms). Untrusted; shown for orientation only. */
  lastWall: number | null;
}

export function inspectDevices(
  kernel: Kernel,
  anchors: Readonly<Record<string, string>>,
): DeviceInspection[] {
  const events = kernel.linearized();
  const model = deriveTrust(kernel.workspaceId, events, anchors);
  const forks = new Set(kernel.status().equivocatingDevices);
  const activity = new Map<string, SignedEvent[]>();
  for (const e of events) activity.set(e.header.dev, [...(activity.get(e.header.dev) ?? []), e]);
  const kids = new Set([...model.devices.keys(), ...activity.keys()]);
  return [...kids].sort().map((kid) => {
    const d = model.devices.get(kid);
    const mine = activity.get(kid) ?? [];
    let valid = 0;
    let suspect = 0;
    for (const e of mine)
      if (kernel.eventStatus(e.id) === "SUSPECT") suspect++;
      else valid++;
    const seqs = mine.map((e) => e.header.seq);
    return {
      kid,
      fingerprint: keyFingerprint(kid),
      actor: d?.actor ?? mine[0]?.header.actor ?? "",
      roles: d?.roles ?? [],
      status: d?.status ?? "unknown",
      admittedBy: d?.admittedBy ?? null,
      removals: d?.removals ?? [],
      rotatedTo: d?.rotatedTo ?? null,
      rotatedFrom: d?.rotatedFrom ?? null,
      equivocated: forks.has(kid),
      events: { total: mine.length, valid, suspect },
      firstSeq: seqs.length ? Math.min(...seqs) : null,
      headSeq: seqs.length ? Math.max(...seqs) : null,
      lastWall: mine.length ? Math.max(...mine.map((e) => e.header.wall)) : null,
    };
  });
}

export interface RevocationCase {
  device: string;
  actor: string;
  removalId: string;
  removedBy: string;
  reason: string;
  /** Events of the device accepted into the ledger but concurrent with the removal. */
  concurrent: { id: string; type: string; aggregate: string; wall: number }[];
  affectedAggregates: string[];
}

export function reconcileRevocations(kernel: Kernel): RevocationCase[] {
  const events = kernel.linearized();
  const out: RevocationCase[] = [];
  for (const r of events.filter((e) => e.header.type === "workspace.device.removed")) {
    const device = asText(r.payload["device"]);
    const concurrent = events
      .filter((e) => e.header.dev === device && kernel.eventStatus(e.id) === "SUSPECT")
      .map((e) => ({
        id: e.id,
        type: e.header.type,
        aggregate: `${e.header.agg.type}:${e.header.agg.id}`,
        wall: e.header.wall,
      }));
    out.push({
      device,
      actor: events.find((e) => e.header.dev === device)?.header.actor ?? "",
      removalId: r.id,
      removedBy: r.header.actor,
      reason: asText(r.payload["reason"]),
      concurrent,
      affectedAggregates: [...new Set(concurrent.map((c) => c.aggregate))].sort(),
    });
  }
  return out;
}
