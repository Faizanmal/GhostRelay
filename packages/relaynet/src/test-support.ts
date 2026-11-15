/** Test fixtures for RelayNet (not exported). */
import {
  Kernel,
  MemoryPersistence,
  softwareSigner,
  type EventRegistry,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import type { BlobSync } from "./blobs";
import type { Limits } from "./limits";
import { SyncNode } from "./node";
import type { Session } from "./session";
import { TRANSPORTS } from "./transport";
import type { LoopbackNetwork } from "./transports/loopback";

export const WS = "ws-relay";

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 77;
  return softwareSigner(seed);
}

export interface Replica {
  name: string;
  signer: Signer;
  actor: string;
  kernel: Kernel;
  node: SyncNode;
  persistence: MemoryPersistence;
}

export const ANCHOR = { signer: signer(1), actor: "founder" };
export const anchors = (): Record<string, string> => ({ [ANCHOR.signer.deviceId]: ANCHOR.actor });

/** Fast timeouts so retry and recovery paths run within test time. */
export const TEST_LIMITS: Partial<Limits> = {
  ackTimeoutMs: 120,
  maxRetries: 8,
  handshakeTimeoutMs: 3000,
  idleTimeoutMs: 20_000,
  pingIntervalMs: 2000,
  violationsBeforeClose: 50,
  peerQuarantineMs: 200,
};

export interface ReplicaOptions {
  registry?: EventRegistry;
  blobs?: (kernel: Kernel) => BlobSync;
}

export async function replica(
  name: string,
  s: Signer,
  actor: string,
  extra: Partial<Limits> = {},
  opts: ReplicaOptions = {},
): Promise<Replica> {
  const persistence = new MemoryPersistence();
  const kernel = await Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: anchors(),
    signer: s,
    actor,
    ...(opts.registry ? { registry: opts.registry } : {}),
  });
  const node = await SyncNode.create({
    kernel,
    signer: s,
    actor,
    workspaceId: WS,
    limits: { ...TEST_LIMITS, ...extra },
    ...(opts.blobs ? { blobs: opts.blobs(kernel) } : {}),
  });
  return { name, signer: s, actor, kernel, node, persistence };
}

/** Founder replica with the workspace created and the given members admitted. */
export async function founder(
  members: { signer: Signer; actor: string; roles: Role[] }[],
  extra: Partial<Limits> = {},
  opts: ReplicaOptions = {},
): Promise<Replica> {
  const r = await replica("founder", ANCHOR.signer, ANCHOR.actor, extra, opts);
  await r.kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Relay test" },
  });
  await r.kernel.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: WS },
    payload: { siteId: "site-1", name: "Depot" },
  });
  for (const m of members) {
    await r.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  }
  return r;
}

/** Connect two replicas over the loopback network. Returns both sessions. */
export function connect(net: LoopbackNetwork, a: Replica, b: Replica): [Session, Session] {
  const [la, lb] = net.link(a.name, b.name);
  const sb = b.node.attach(lb, "R", TRANSPORTS.loopback);
  const sa = a.node.attach(la, "I", TRANSPORTS.loopback);
  return [sa, sb];
}

export async function waitFor(
  check: () => boolean,
  timeoutMs = 20_000,
  what = "condition",
): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

export function converged(rs: readonly Replica[]): boolean {
  const first = rs[0];
  if (!first) return true;
  const ids = first.kernel
    .linearized()
    .map((e) => e.id)
    .join(",");
  const hash = first.kernel.stateHash();
  return rs.every(
    (r) =>
      r.kernel
        .linearized()
        .map((e) => e.id)
        .join(",") === ids &&
      r.kernel.stateHash() === hash &&
      r.kernel.status().pending === 0,
  );
}

export const task = (id: string) => ({
  type: "task.created",
  aggregate: { type: "task", id },
  payload: { title: `Task ${id}`, siteId: "site-1", assetId: null, priority: "normal" },
});
