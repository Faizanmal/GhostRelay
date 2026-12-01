/** Test fixtures (not exported): kernels with the flow catalog, fake local actions, controllable connectivity. */
import {
  EventRegistry,
  Kernel,
  MemoryPersistence,
  WORKSPACE_EVENTS,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import type { Locality } from "./catalog";
import type { FlowContext } from "./commands";
import { localConnectors, type Connector, type LocalActions } from "./connectors";
import { FLOW_EVENTS } from "./events";
import { flowProjector } from "./projector";
import { FlowRuntime, type Connectivity } from "./runtime";

export const WS = "ws-flow";
export const T0 = 1_800_000_000_000;

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 99;
  return softwareSigner(seed);
}
export const FOUNDER = { signer: signer(1), actor: "maya" };

export function flowRegistry(extra: Parameters<EventRegistry["register"]> = []): EventRegistry {
  return new EventRegistry().register(...WORKSPACE_EVENTS, ...FLOW_EVENTS, ...extra);
}

export class Clock {
  t = T0;
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}

export async function openKernel(
  s: Signer,
  actor: string,
  clock: Clock,
  persistence = new MemoryPersistence(),
  registry = flowRegistry(),
): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: { [FOUNDER.signer.deviceId]: FOUNDER.actor },
    signer: s,
    actor,
    registry,
    projectors: [flowProjector],
    clock: clock.now,
  });
}

export async function founder(
  clock: Clock,
  members: { signer: Signer; actor: string; roles: Role[] }[] = [],
  registry = flowRegistry(),
): Promise<Kernel> {
  const k = await openKernel(
    FOUNDER.signer,
    FOUNDER.actor,
    clock,
    new MemoryPersistence(),
    registry,
  );
  await k.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Flow test" },
  });
  for (const m of members)
    await k.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  return k;
}

export const ctxOf = (k: Kernel, deviceId: string, clock: Clock): FlowContext => ({
  ledger: k,
  deviceId,
  now: clock.now,
});

/** Records created by the local connectors; ids repeat on duplicates (natural idempotency). */
export class FakeLocal implements LocalActions {
  tasks = new Map<string, { title: string; priority: string }>();
  incidents = new Map<string, { title: string; severity: number }>();
  notes = new Map<string, { title: string; body: string }>();
  calls = 0;
  failNext = 0;
  createTask(i: { id: string; title: string; priority: string }) {
    this.calls++;
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error("storage busy"));
    }
    const existed = this.tasks.has(i.id);
    this.tasks.set(i.id, { title: i.title, priority: i.priority });
    return Promise.resolve({ id: i.id, existed });
  }
  declareIncident(i: { id: string; title: string; severity: number }) {
    this.calls++;
    const existed = this.incidents.has(i.id);
    this.incidents.set(i.id, { title: i.title, severity: i.severity });
    return Promise.resolve({ id: i.id, existed });
  }
  notify(i: { id: string; title: string; body: string }) {
    this.calls++;
    this.notes.set(i.id, { title: i.title, body: i.body });
    return Promise.resolve();
  }
}

export class Net implements Connectivity {
  up: Record<Locality, boolean> = { offline: true, edge: true, cloud: true };
  private l = new Set<() => void>();
  available(x: Locality) {
    return this.up[x];
  }
  subscribe(f: () => void) {
    this.l.add(f);
    return () => this.l.delete(f);
  }
  set(x: Locality, v: boolean) {
    this.up[x] = v;
    for (const f of this.l) f();
  }
}

export function runtime(
  k: Kernel,
  deviceId: string,
  clock: Clock,
  connectors: Connector[],
  net: Connectivity = new Net(),
): FlowRuntime {
  return new FlowRuntime({
    ledger: k,
    deviceId,
    connectors,
    connectivity: net,
    clock: clock.now,
    tickMs: 0,
  });
}

/** Pump until nothing changes (effects resolve on microtasks/timers). */
export async function settle(rt: FlowRuntime, k: Kernel, rounds = 40): Promise<void> {
  let last = -1;
  for (let i = 0; i < rounds; i++) {
    await rt.pump();
    await new Promise((r) => setTimeout(r, 1));
    const n = k.status().events;
    if (n === last && rt.inFlight.size === 0) return;
    last = n;
  }
}

export { localConnectors };
