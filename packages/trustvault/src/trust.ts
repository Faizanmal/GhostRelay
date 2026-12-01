/**
 * Offline device-trust derivation from a set of events and pinned trust anchors (no ledger needed).
 *
 * Rules (docs/security/trustvault-crypto-spec.md §6):
 *  - Anchors are trusted as owners and cannot be removed.
 *  - A device is admitted by an integrity-valid `workspace.device.admitted` signed by a trusted device holding the
 *    owner or admin role (owner admissions need an owner). Computed as a fixpoint, so admission chains work.
 *  - A removal (`workspace.device.removed`) counts when signed by a trusted manager.
 *  - An event by a removed device is `revoked-device` unless the event is provably in the causal past of every
 *    removal of that device (reachable from the removal through `prev`/`deps` inside the given event set).
 *    Unprovable means revoked: the verifier never assumes an event predates a revocation.
 */
import {
  asText,
  compareLin,
  linRef,
  verifyIntegrity,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import { verifyRotationCertificate } from "./rotation-cert";

export type TrustState = "valid" | "invalid" | "unknown-trust" | "revoked-device";

export interface DeviceTrust {
  kid: string;
  actor: string;
  roles: string[];
  status: "anchor" | "admitted" | "removed";
  admittedBy: string | null;
  admissionId: string | null;
  removals: { id: string; by: string; reason: string }[];
  rotatedTo: string | null;
  rotatedFrom: string | null;
}

export interface TrustModel {
  ws: string;
  devices: Map<string, DeviceTrust>;
  /** Removal id → ancestor ids (within the event set). */
  ancestors: (id: string) => ReadonlySet<string>;
  intact: ReadonlySet<string>;
}

const MANAGER = new Set(["owner", "admin"]);

export function deriveTrust(
  ws: string,
  events: readonly unknown[],
  anchors: Readonly<Record<string, string>>,
): TrustModel {
  const intactEvents: SignedEvent[] = [];
  for (const raw of events) {
    if (!verifyIntegrity(raw) && (raw as SignedEvent).header.ws === ws)
      intactEvents.push(raw as SignedEvent);
  }
  intactEvents.sort((a, b) => compareLin(linRef(a), linRef(b)));
  const byId = new Map(intactEvents.map((e) => [e.id, e]));
  const devices = new Map<string, DeviceTrust>();
  for (const [kid, actor] of Object.entries(anchors))
    devices.set(kid, {
      kid,
      actor,
      roles: ["owner"],
      status: "anchor",
      admittedBy: null,
      admissionId: null,
      removals: [],
      rotatedTo: null,
      rotatedFrom: null,
    });

  const manager = (e: SignedEvent) => {
    const d = devices.get(e.header.dev);
    return d?.actor === e.header.actor &&
      d.status !== "removed" &&
      d.roles.some((r) => MANAGER.has(r))
      ? d
      : undefined;
  };

  const admissions = intactEvents.filter((e) => e.header.type === "workspace.device.admitted");
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of admissions) {
      const device = asText(e.payload["device"]);
      if (devices.has(device)) continue;
      const by = manager(e);
      if (!by) continue;
      const rawRoles = e.payload["roles"];
      const roles = Array.isArray(rawRoles) ? rawRoles.map((r) => asText(r)) : [];
      if (roles.includes("owner") && !by.roles.includes("owner")) continue;
      devices.set(device, {
        kid: device,
        actor: asText(e.payload["actor"]),
        roles,
        status: "admitted",
        admittedBy: e.header.dev,
        admissionId: e.id,
        removals: [],
        rotatedTo: null,
        rotatedFrom: null,
      });
      changed = true;
    }
  }
  for (const e of intactEvents) {
    if (e.header.type === "workspace.device.removed") {
      const target = devices.get(asText(e.payload["device"]));
      if (!target || target.status === "anchor" || !manager(e)) continue;
      target.removals.push({ id: e.id, by: e.header.dev, reason: asText(e.payload["reason"]) });
    } else if (e.header.type === "trust.key.rotated" && manager(e)) {
      if (!verifyRotationCertificate(e.payload, ws)) continue;
      const from = devices.get(asText(e.payload["oldDevice"]));
      const to = devices.get(asText(e.payload["newDevice"]));
      if (from) from.rotatedTo = asText(e.payload["newDevice"]);
      if (to) to.rotatedFrom = asText(e.payload["oldDevice"]);
    }
  }
  for (const d of devices.values()) if (d.removals.length) d.status = "removed";

  const memo = new Map<string, Set<string>>();
  const ancestors = (id: string): ReadonlySet<string> => {
    const hit = memo.get(id);
    if (hit) return hit;
    const seen = new Set<string>();
    const stack = [id];
    while (stack.length) {
      const e = byId.get(stack.pop() ?? "");
      if (!e) continue;
      for (const p of [e.header.prev, ...e.header.deps]) {
        if (p && !seen.has(p)) {
          seen.add(p);
          stack.push(p);
        }
      }
    }
    memo.set(id, seen);
    return seen;
  };
  return { ws, devices, ancestors, intact: new Set(byId.keys()) };
}

export interface EventVerdict {
  id: string;
  type: string;
  dev: string;
  actor: string;
  state: TrustState;
  reasons: string[];
}

/** Classify one event against the trust model. */
export function classifyEvent(model: TrustModel, raw: unknown): EventVerdict {
  const p = verifyIntegrity(raw);
  const e = raw as Partial<SignedEvent> | null;
  const base = {
    id: typeof e?.id === "string" ? e.id : "?",
    type: e?.header?.type ?? "?",
    dev: e?.header?.dev ?? "?",
    actor: e?.header?.actor ?? "?",
  };
  if (p) return { ...base, state: "invalid", reasons: [`${p.problem}: ${p.detail}`] };
  const ev = raw as SignedEvent;
  if (ev.header.ws !== model.ws)
    return { ...base, state: "invalid", reasons: [`belongs to workspace ${ev.header.ws}`] };
  const d = model.devices.get(ev.header.dev);
  if (!d)
    return {
      ...base,
      state: "unknown-trust",
      reasons: ["signature is valid but the signing device is not an anchor or admitted device"],
    };
  if (d.actor !== ev.header.actor)
    return {
      ...base,
      state: "unknown-trust",
      reasons: [`device is admitted for ${d.actor}, not ${ev.header.actor}`],
    };
  const unproven = d.removals.filter((r) => !model.ancestors(r.id).has(ev.id));
  if (unproven.length)
    return {
      ...base,
      state: "revoked-device",
      reasons: unproven.map(
        (r) =>
          `device was removed (${r.reason || "no reason"}) by event ${r.id.slice(0, 12)} and this event is not provably earlier`,
      ),
    };
  return {
    ...base,
    state: "valid",
    reasons: d.removals.length ? ["signed before the device was removed"] : [],
  };
}

const RANK: Record<TrustState, number> = {
  valid: 0,
  "unknown-trust": 1,
  "revoked-device": 2,
  invalid: 3,
};

export function worst(states: Iterable<TrustState>): TrustState {
  let w: TrustState = "valid";
  for (const s of states) if (RANK[s] > RANK[w]) w = s;
  return w;
}
