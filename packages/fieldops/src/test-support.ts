/** Test fixtures: FieldOps replicas on a RelayNet loopback network with blob sync (not exported). */
import {
  Kernel,
  MemoryPersistence,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import {
  LoopbackNetwork,
  MemoryBlobStore,
  Reconnector,
  SyncNode,
  TRANSPORTS,
  blobSync,
  type Limits,
} from "@ghostrelay/relaynet";
import { execute, type Command, type FieldOpsContext } from "./commands";
import { fieldOpsRegistry } from "./events";
import { fieldOpsProjectors } from "./projector";

export const WS = "ws-fieldops";

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 42;
  return softwareSigner(seed);
}

export const FOUNDER = { signer: signer(1), actor: "olga" };
export const anchors = (): Record<string, string> => ({ [FOUNDER.signer.deviceId]: FOUNDER.actor });

export const TEST_LIMITS: Partial<Limits> = {
  ackTimeoutMs: 120,
  maxRetries: 8,
  handshakeTimeoutMs: 3000,
  idleTimeoutMs: 20_000,
  pingIntervalMs: 500,
  violationsBeforeClose: 50,
  peerQuarantineMs: 200,
};

export interface Replica {
  name: string;
  signer: Signer;
  actor: string;
  kernel: Kernel;
  node: SyncNode;
  store: MemoryBlobStore;
  persistence: MemoryPersistence;
  ctx: FieldOpsContext;
  run(command: Command): Promise<string>;
}

export async function openKernel(
  persistence: MemoryPersistence,
  s: Signer,
  actor: string,
): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: anchors(),
    signer: s,
    actor,
    registry: fieldOpsRegistry(),
    projectors: fieldOpsProjectors(),
  });
}

export async function replica(name: string, s: Signer, actor: string): Promise<Replica> {
  const persistence = new MemoryPersistence();
  const kernel = await openKernel(persistence, s, actor);
  const store = new MemoryBlobStore();
  const node = await SyncNode.create({
    kernel,
    signer: s,
    actor,
    workspaceId: WS,
    limits: TEST_LIMITS,
    blobs: blobSync(kernel, store),
  });
  const ctx: FieldOpsContext = { kernel, deviceId: s.deviceId, actor, evidence: store };
  return {
    name,
    signer: s,
    actor,
    kernel,
    node,
    store,
    persistence,
    ctx,
    run: async (c) => (await execute(ctx, c)).id,
  };
}

/** Founder with the workspace, one site and the given members admitted. */
export async function founder(
  members: { signer: Signer; actor: string; roles: Role[] }[],
): Promise<Replica> {
  const r = await replica("f", FOUNDER.signer, FOUNDER.actor);
  await r.kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Harbor water works" },
  });
  await r.run({ op: "site.define", siteId: "site-north", name: "North pumping station" });
  for (const m of members) {
    await r.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  }
  return r;
}

/** Keeps a pair connected over the loopback network; partitions make dials fail until healed. */
export function keepConnected(net: LoopbackNetwork, a: Replica, b: Replica): Reconnector {
  const rc = new Reconnector(
    () => {
      const [la, lb] = net.link(a.name, b.name);
      b.node.attach(lb, "R", TRANSPORTS.loopback);
      return Promise.resolve(la);
    },
    (link) => {
      a.node.attach(link, "I", TRANSPORTS.loopback);
    },
    { baseMs: 20, maxMs: 200 },
  );
  rc.start();
  return rc;
}

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 30_000,
  what = "condition",
): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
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

export { LoopbackNetwork };
