/**
 * Authority as of a cut (requirements R1.4). Rebuilds the member table from the admission and removal events
 * inside the cut with the kernel's `AuthorityIndex`, so roles are what the cut's causal past granted, not what
 * the ledger grants today. Events later classified SUSPECT are listed so the UI can highlight them.
 */
import {
  AuthorityIndex,
  asText,
  mergeClocks,
  type Role,
  type VectorClock,
} from "@ghostrelay/kernel/core";
import type { ResolvedCut } from "./cut";

export interface MemberView {
  device: string;
  actor: string;
  roles: readonly Role[];
  /** anchor: trust anchor; removed: a removal is in the cut's causal past. */
  state: "anchor" | "member" | "removed";
}

export interface AuthorityView {
  members: readonly MemberView[];
  /** SUSPECT events inside the cut (later classified: equivocation or concurrent removal). */
  suspectEvents: readonly { id: string; type: string; actor: string; dev: string }[];
}

export function authorityAt(
  cut: ResolvedCut,
  anchors: Readonly<Record<string, string>>,
): AuthorityView {
  const index = new AuthorityIndex(new Map(Object.entries(anchors)));
  const admitted = new Map<string, string>();
  const clocks: VectorClock[] = [];
  for (const e of cut.events) {
    clocks.push(e.vc);
    const h = e.event.header;
    const p = e.projected?.payload ?? e.event.payload;
    if (h.type === "workspace.device.admitted") {
      const device = asText(p["device"]);
      const actor = asText(p["actor"]);
      admitted.set(device, actor);
      index.addAdmission({
        id: e.id,
        dev: h.dev,
        seq: h.seq,
        device,
        actor,
        roles: p["roles"] as Role[],
      });
    } else if (h.type === "workspace.device.removed") {
      index.addRemoval({ id: e.id, dev: h.dev, seq: h.seq, device: asText(p["device"]), vc: e.vc });
    }
  }
  const vc = mergeClocks(clocks);
  const members: MemberView[] = [];
  for (const [device, actor] of Object.entries(anchors))
    members.push({
      device,
      actor,
      roles: [...index.rolesAt(vc, device, actor)].sort(),
      state: "anchor",
    });
  for (const [device, actor] of [...admitted].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (device in anchors) continue;
    const roles = [...index.rolesAt(vc, device, actor)].sort();
    members.push({ device, actor, roles, state: roles.length ? "member" : "removed" });
  }
  const suspectEvents = cut.events
    .filter((e) => e.status === "SUSPECT")
    .map((e) => ({
      id: e.id,
      type: e.event.header.type,
      actor: e.event.header.actor,
      dev: e.event.header.dev,
    }));
  return { members, suspectEvents };
}
