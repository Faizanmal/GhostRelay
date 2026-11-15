/** Test fixtures (not exported from the package index). */
import { softwareSigner, type Signer } from "./codec";
import { Kernel, type KernelOptions } from "./kernel";
import type { Role } from "./registry";
import { MemoryPersistence } from "./persistence/memory";
import type { Persistence } from "./persistence/port";
import type { SignedEvent } from "./envelope";

export const WS = "ws-test";

export function seedSigner(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n & 0xff;
  seed[1] = (n >> 8) & 0xff;
  seed[31] = 7;
  return softwareSigner(seed);
}

export interface Member {
  signer: Signer;
  actor: string;
  roles: Role[];
}

export const ANCHOR: Member = { signer: seedSigner(1), actor: "user-anchor", roles: ["owner"] };

export function anchors(): Record<string, string> {
  return { [ANCHOR.signer.deviceId]: ANCHOR.actor };
}

let clockValue = 1_800_000_000_000;
export function testClock(): number {
  clockValue += 1;
  return clockValue;
}

export async function openKernel(
  member: Member | null,
  persistence: Persistence = new MemoryPersistence(),
  extra: Partial<KernelOptions> = {},
): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: anchors(),
    ...(member ? { signer: member.signer, actor: member.actor } : {}),
    clock: testClock,
    ...extra,
  });
}

/** Anchor creates the workspace, a site and admits the given members. Returns the genesis events. */
export async function bootstrap(
  members: readonly Member[],
): Promise<{ anchor: Kernel; events: SignedEvent[] }> {
  const anchor = await openKernel(ANCHOR);
  await anchor.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Test workspace" },
  });
  await anchor.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: WS },
    payload: { siteId: "site-1", name: "North depot" },
  });
  for (const m of members) {
    await anchor.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  }
  return { anchor, events: anchor.linearized() };
}

export function member(n: number, roles: Role[]): Member {
  return { signer: seedSigner(100 + n), actor: `user-${String(n)}`, roles };
}

/** Exchange all missing events in both directions (one anti-entropy round). */
export async function exchange(a: Kernel, b: Kernel): Promise<void> {
  const toB = a.missingFor(b.frontier());
  const toA = b.missingFor(a.frontier());
  await b.ingest(toB);
  await a.ingest(toA);
}
