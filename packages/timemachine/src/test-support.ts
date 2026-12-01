/** Test fixtures (not exported from the package index): a small multi-device world on the real kernel. */
import {
  DEFAULT_PROJECTORS,
  Kernel,
  MemoryPersistence,
  defaultRegistry,
  softwareSigner,
  type AppendCommand,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import { prepare, type PreparedLedger } from "./ledger";
import { Replayer, type ReplayConfig } from "./replay";

export const WS = "ws-tm";

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n & 0xff;
  seed[1] = (n >> 8) & 0xff;
  seed[31] = 9;
  return softwareSigner(seed);
}

export interface Member {
  signer: Signer;
  actor: string;
  roles: Role[];
}

export const ANCHOR: Member = { signer: signer(1), actor: "anchor", roles: ["owner"] };
export const MEMBERS: Member[] = [
  { signer: signer(11), actor: "ana", roles: ["operator"] },
  { signer: signer(12), actor: "bo", roles: ["operator"] },
  { signer: signer(13), actor: "cy", roles: ["field"] },
];
export const ANCHORS: Record<string, string> = { [ANCHOR.signer.deviceId]: ANCHOR.actor };

export function clockFrom(start: number): () => number {
  let t = start;
  return () => (t += 1000);
}

export async function open(m: Member, clock = clockFrom(1_800_000_000_000)): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence: new MemoryPersistence(),
    anchors: ANCHORS,
    signer: m.signer,
    actor: m.actor,
    clock,
  });
}

/** Anchor creates the workspace and admits every member. Returns one replica per member plus the anchor. */
export async function world(): Promise<{ anchor: Kernel; replicas: Kernel[] }> {
  const anchor = await open(ANCHOR);
  await anchor.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "TimeMachine test" },
  });
  await anchor.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: WS },
    payload: { siteId: "site-1", name: "North depot" },
  });
  for (const m of MEMBERS)
    await anchor.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  const replicas: Kernel[] = [];
  let n = 0;
  for (const m of MEMBERS) {
    const k = await open(m, clockFrom(1_800_000_000_000 + 500 * ++n));
    await k.ingest(anchor.linearized());
    replicas.push(k);
  }
  return { anchor, replicas };
}

export async function sync(a: Kernel, b: Kernel): Promise<void> {
  await b.ingest(a.linearized());
  await a.ingest(b.linearized());
}

export async function syncAll(ks: readonly Kernel[]): Promise<void> {
  for (let round = 0; round < 2; round++)
    for (const a of ks) for (const b of ks) if (a !== b) await sync(a, b);
}

const ASSET_STATUS = ["operational", "degraded", "out_of_service"];

/** A small deterministic command vocabulary over the kernel's built-in aggregates. */
export function command(action: number, target: number, choice: number, n: number): AppendCommand {
  const asset = { type: "asset", id: `asset-${String(target % 4)}` };
  const task = { type: "task", id: `task-${String(target % 3)}` };
  switch (action % 6) {
    case 0:
      return {
        type: "asset.registered",
        aggregate: asset,
        payload: { name: `Asset ${String(target % 4)}`, kind: "pump", siteId: "site-1" },
      };
    case 1:
    case 2:
      return {
        type: "asset.status.set",
        aggregate: asset,
        payload: { status: ASSET_STATUS[choice % 3] ?? "operational", reason: `r${String(n)}` },
      };
    case 3:
      return {
        type: "asset.renamed",
        aggregate: asset,
        payload: { name: `Asset ${String(target % 4)}.${String(choice)}` },
      };
    case 4:
      return {
        type: "task.created",
        aggregate: task,
        payload: {
          title: `Task ${String(n)}`,
          siteId: "site-1",
          assetId: null,
          priority: "normal",
        },
      };
    default:
      return {
        type: "task.assigned",
        aggregate: task,
        payload: { assignee: ["maria", "omar", "li"][choice % 3] ?? "maria" },
      };
  }
}

export interface Op {
  who: number;
  action: number;
  target: number;
  choice: number;
  /** Exchange events between all replicas after this operation. */
  sync: boolean;
}

/** Apply random operations across replicas, syncing at the flagged points, then heal fully. */
export async function run(ops: readonly Op[]): Promise<{ kernel: Kernel; replicas: Kernel[] }> {
  const { replicas } = await world();
  let n = 0;
  for (const op of ops) {
    const k = replicas[op.who % replicas.length];
    if (!k) continue;
    try {
      await k.append(command(op.action, op.target, op.choice, n++));
    } catch {
      // A command the local view rejects (for example an unknown aggregate state) is simply skipped.
    }
    if (op.sync) await syncAll(replicas);
  }
  await syncAll(replicas);
  const first = replicas[0];
  if (!first) throw new Error("no replicas");
  return { kernel: first, replicas };
}

export function replayer(
  kernel: Kernel,
  cfg: Partial<ReplayConfig> = {},
  receipts?: ReadonlyMap<string, number | null>,
): { replayer: Replayer; ledger: PreparedLedger } {
  const registry = defaultRegistry();
  const ledger = prepare(kernel, { registry, ...(receipts ? { receipts } : {}) });
  return {
    ledger,
    replayer: new Replayer(ledger, {
      projectors: DEFAULT_PROJECTORS,
      registry,
      checkpointEvery: 8,
      ...cfg,
    }),
  };
}
