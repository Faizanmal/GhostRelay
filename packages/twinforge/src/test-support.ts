/** Test fixtures (not exported): kernels with the twin catalog, the demo twin, a simulation driver. */
import {
  EventRegistry,
  Kernel,
  MemoryPersistence,
  WORKSPACE_EVENTS,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import { executeTwin, type TwinCommand, type TwinContext } from "./commands";
import { TwinEngine, type EngineOptions } from "./engine";
import { TWIN_EVENTS } from "./events";
import { buildModel } from "./model";
import { twinProjector } from "./projector";
import { DEMO_SEED, demoCommands } from "./seed";
import { Simulator, runsFromRows, type SimConfig } from "./simulator";
import { MemoryTelemetryStore } from "./telemetry";

export const WS = "ws-twin";
export const EPOCH = 1_800_000_000_000;

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 77;
  return softwareSigner(seed);
}

export const FOUNDER = { signer: signer(1), actor: "ines" };

export function twinRegistry(): EventRegistry {
  return new EventRegistry().register(...WORKSPACE_EVENTS, ...TWIN_EVENTS);
}

export async function openKernel(
  s: Signer,
  actor: string,
  persistence = new MemoryPersistence(),
): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: { [FOUNDER.signer.deviceId]: FOUNDER.actor },
    signer: s,
    actor,
    registry: twinRegistry(),
    projectors: [twinProjector],
  });
}

export interface Node {
  kernel: Kernel;
  ctx: TwinContext;
  clock: { now: number };
  run(c: TwinCommand): Promise<string>;
}

export async function node(s: Signer, actor: string): Promise<Node> {
  const kernel = await openKernel(s, actor);
  const clock = { now: EPOCH };
  const ctx: TwinContext = { ledger: kernel, now: () => clock.now };
  return { kernel, ctx, clock, run: async (c) => (await executeTwin(ctx, c)).id };
}

export async function founder(
  members: { signer: Signer; actor: string; roles: Role[] }[] = [],
): Promise<Node> {
  const n = await node(FOUNDER.signer, FOUNDER.actor);
  await n.kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Twin test" },
  });
  for (const m of members)
    await n.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  return n;
}

export async function seedDemo(n: Node, seed = DEMO_SEED): Promise<void> {
  for (const c of demoCommands(EPOCH, seed)) await n.run(c);
}

/** Copy every event from `from` into `to` (any order is fine: the kernel buffers missing deps). */
export async function sync(from: Kernel, to: Kernel): Promise<void> {
  await to.ingest(from.linearized());
}

export interface Driver {
  sim: Simulator;
  engine: TwinEngine;
  store: MemoryTelemetryStore;
  config: SimConfig;
  /** Run ticks [from, to); refreshes the scenario schedule from the ledger first. */
  run(from: number, to: number): Promise<void>;
}

export function driver(n: Node, options: EngineOptions = {}): Driver {
  const row = n.kernel.get("tw_sim", "sim-main");
  if (!row) throw new Error("simulator not configured");
  const config: SimConfig = {
    simId: "sim-main",
    seed: Number(row["seed"]),
    epochMs: Number(row["epochMs"]),
    periodMs: Number(row["periodMs"]),
  };
  const store = new MemoryTelemetryStore();
  const model = () => buildModel(n.kernel);
  const sim = new Simulator(config, model(), runsFromRows(n.kernel.rows("tw_scenarios")));
  const engine = new TwinEngine(n.kernel, store, model, options);
  return {
    sim,
    engine,
    store,
    config,
    async run(from, to) {
      sim.setRuns(runsFromRows(n.kernel.rows("tw_scenarios")));
      for (let tick = from; tick < to; tick++) {
        const t = sim.timeOf(tick);
        n.clock.now = t;
        await engine.ingest(sim.sampleTick(tick), t);
        await engine.tick(t);
      }
    },
  };
}

export const openAlerts = (k: Kernel) => k.rows("tw_alerts").filter((a) => a["open"] === true);
