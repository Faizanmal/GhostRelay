/** Test fixtures (not exported from the package). */
import {
  Kernel,
  MemoryPersistence,
  defaultRegistry,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import { trustVaultEvents } from "./events";

export const WS = "ws-tv";
export const T0 = 1_800_000_000_000;

export function signer(n: number, salt = 7): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = salt;
  return softwareSigner(seed);
}

export const FOUNDER = { signer: signer(1), actor: "founder" };
export const ANCHORS = { [FOUNDER.signer.deviceId]: FOUNDER.actor };

export const registry = (ws = WS) => defaultRegistry().register(...trustVaultEvents(ws));

export function open(
  s: Signer,
  actor: string,
  o: { ws?: string; anchors?: Record<string, string>; clock?: () => number } = {},
): Promise<Kernel> {
  let t = T0;
  return Kernel.open({
    workspaceId: o.ws ?? WS,
    persistence: new MemoryPersistence(),
    anchors: o.anchors ?? ANCHORS,
    signer: s,
    actor,
    registry: registry(o.ws ?? WS),
    clock: o.clock ?? (() => (t += 1000)),
  });
}

export async function workspace(
  members: { signer: Signer; actor: string; roles: Role[] }[] = [],
): Promise<Kernel> {
  const k = await open(FOUNDER.signer, FOUNDER.actor);
  await k.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "TrustVault test" },
  });
  await k.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: WS },
    payload: { siteId: "s1", name: "Depot" },
  });
  for (const m of members)
    await k.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  return k;
}

/** Copy every event `from` has into `to` (one-way anti-entropy). */
export async function sync(from: Kernel, to: Kernel): Promise<void> {
  await to.ingest(from.linearized());
}

export function incident(k: Kernel, id: string, title: string) {
  return k.append({
    type: "incident.declared",
    aggregate: { type: "incident", id },
    payload: { title, severity: 3, assetId: null },
  });
}

/** Fast scrypt cost for tests only (production default is logN 17). */
export const TEST_COST = { logN: 14, r: 8, p: 1 };
