/**
 * Causal authorization (ADR 0007, ADR 0021 §5).
 *
 * AuthCausal(e) is a pure function of closure(e). Membership questions use vector clocks:
 *   a ∈ closure(e)  ⇔  vc(e)[a.dev] ≥ a.seq
 * Suspicion (deny-overrides) is monotone in the event set and independent of ingestion order.
 */
import { asText } from "./codec";
import type { EventDefinition, Role } from "./registry";
import type { Payload } from "./envelope";

export type VectorClock = Readonly<Record<string, number>>;

export interface CausalRef {
  dev: string;
  seq: number;
}

export function inClosure(vc: VectorClock, ref: CausalRef): boolean {
  return (vc[ref.dev] ?? 0) >= ref.seq;
}

export function mergeClocks(
  clocks: readonly VectorClock[],
  self?: CausalRef,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const clock of clocks) {
    for (const [dev, seq] of Object.entries(clock)) if ((out[dev] ?? 0) < seq) out[dev] = seq;
  }
  if (self) out[self.dev] = Math.max(out[self.dev] ?? 0, self.seq);
  return out;
}

export interface Admission extends CausalRef {
  id: string;
  device: string;
  actor: string;
  roles: readonly Role[];
}

export interface Removal extends CausalRef {
  id: string;
  device: string;
  /** Vector clock of the removal event itself (its causal past plus itself). */
  vc: VectorClock;
}

export type AuthVerdict =
  { verdict: "VALID"; roles: ReadonlySet<Role> } | { verdict: "INVALID"; reason: string };

/** Authority index over accepted (AuthCausal-VALID) workspace.device.* events. */
export class AuthorityIndex {
  private readonly admissions = new Map<string, Admission[]>();
  private readonly removals = new Map<string, Removal[]>();

  constructor(
    /** Trust anchors: device id -> principal. Anchors are owners and cannot be removed. */
    readonly anchors: ReadonlyMap<string, string>,
  ) {}

  addAdmission(a: Admission): void {
    const list = this.admissions.get(a.device) ?? [];
    list.push(a);
    this.admissions.set(a.device, list);
  }

  addRemoval(r: Removal): void {
    const list = this.removals.get(r.device) ?? [];
    list.push(r);
    this.removals.set(r.device, list);
  }

  removalsOf(device: string): readonly Removal[] {
    return this.removals.get(device) ?? [];
  }

  /** Roles of `device` acting as `actor` in the causal past described by `vc`. Empty set: not a member. */
  rolesAt(vc: VectorClock, device: string, actor: string): ReadonlySet<Role> {
    if (this.anchors.get(device) === actor) return new Set<Role>(["owner"]);
    if (this.anchors.has(device)) return new Set();
    if ((this.removals.get(device) ?? []).some((r) => inClosure(vc, r))) return new Set();
    const roles = new Set<Role>();
    for (const a of this.admissions.get(device) ?? []) {
      if (a.actor === actor && inClosure(vc, a)) for (const role of a.roles) roles.add(role);
    }
    return roles;
  }

  /**
   * AuthCausal for an event whose own vector clock (excluding itself) is `pastVc`.
   * The event's own (dev, seq) is not in its past, so a self-admission is impossible.
   */
  authorize(input: {
    pastVc: VectorClock;
    dev: string;
    actor: string;
    type: string;
    seq: number;
    payload: Payload;
    definition: EventDefinition | undefined;
  }): AuthVerdict {
    const { pastVc, dev, actor, type, payload, definition } = input;
    if (type === "workspace.created") {
      return this.anchors.get(dev) === actor && input.seq === 1
        ? { verdict: "VALID", roles: new Set<Role>(["owner"]) }
        : {
            verdict: "INVALID",
            reason: "only a trust anchor's first event may create the workspace",
          };
    }
    const roles = this.rolesAt(pastVc, dev, actor);
    if (roles.size === 0)
      return {
        verdict: "INVALID",
        reason: "device is not an admitted member for this actor in the event's causal past",
      };
    if (!definition) return { verdict: "VALID", roles }; // unknown type from a newer peer: membership only, never projected
    if (!definition.roles.some((r) => roles.has(r))) {
      return { verdict: "INVALID", reason: `roles [${[...roles].join(",")}] may not emit ${type}` };
    }
    if (definition.allow && !definition.allow(payload, roles)) {
      return {
        verdict: "INVALID",
        reason: `${type} payload is not permitted for roles [${[...roles].join(",")}]`,
      };
    }
    if (type === "workspace.device.removed" && this.anchors.has(asText(payload["device"]))) {
      return { verdict: "INVALID", reason: "trust anchors cannot be removed" };
    }
    return { verdict: "VALID", roles };
  }

  /**
   * Deny-overrides suspicion: an event by `dev` at `seq` is SUSPECT if some accepted removal of `dev`
   * does not have it in its causal past (the removal was concurrent), or the device equivocated at or before `seq`.
   */
  isSuspect(dev: string, seq: number, forkSeq: number | undefined): boolean {
    if (forkSeq !== undefined && seq >= forkSeq) return true;
    return (this.removals.get(dev) ?? []).some((r) => !inClosure(r.vc, { dev, seq }));
  }
}
