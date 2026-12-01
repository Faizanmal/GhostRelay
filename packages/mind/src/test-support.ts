/** Test fixtures (not exported). All telemetry here is SIMULATED; models are scripted test doubles. */
import {
  Kernel,
  MemoryPersistence,
  defaultRegistry,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import { kernelDataPort, type AlertData, type DataPort, type TelemetrySeries } from "./data";
import { MIND_EVENTS } from "./events";
import {
  ProviderError,
  type ChatProvider,
  type ChatRequest,
  type ChatResponse,
  type ProviderInfo,
} from "./providers";
import { MemoryCheckpointStore } from "./checkpoint";
import { GhostMind } from "./orchestrator";
import type { ActionExecutor } from "./human";
import type { Action } from "./schema";

export const WS = "ws-mind";
export const T0 = 1_800_000_000_000;

export function signer(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 42;
  return softwareSigner(seed);
}

export const FOUNDER = { signer: signer(1), actor: "olu" };
export const AGENT = { signer: signer(9), actor: "ghostmind" };
export const ANCHORS = { [FOUNDER.signer.deviceId]: FOUNDER.actor };

export const registry = () => defaultRegistry().register(...MIND_EVENTS);

let wall = T0;
export function open(
  s: Signer,
  actor: string,
  persistence = new MemoryPersistence(),
): Promise<Kernel> {
  return Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: ANCHORS,
    signer: s,
    actor,
    registry: registry(),
    clock: () => (wall += 1000),
  });
}

/** Two-way anti-entropy between kernels (in-process stand-in for RelayNet). */
export async function sync(...ks: Kernel[]): Promise<void> {
  for (const a of ks) for (const b of ks) if (a !== b) await b.ingest(a.missingFor(b.frontier()));
}

export interface Fixture {
  human: Kernel;
  agent: Kernel;
}

export async function workspace(
  members: { signer: Signer; actor: string; roles: Role[] }[] = [],
): Promise<Fixture> {
  const human = await open(FOUNDER.signer, FOUNDER.actor);
  const ws = { type: "workspace", id: WS };
  await human.append({
    type: "workspace.created",
    aggregate: ws,
    payload: { name: "North Harbor DC" },
  });
  await human.append({
    type: "workspace.site.defined",
    aggregate: ws,
    payload: { siteId: "s1", name: "Dock" },
  });
  await human.append({
    type: "workspace.device.admitted",
    aggregate: ws,
    payload: {
      device: AGENT.signer.deviceId,
      actor: AGENT.actor,
      roles: ["agent"],
      label: "GhostMind",
    },
  });
  for (const m of members)
    await human.append({
      type: "workspace.device.admitted",
      aggregate: ws,
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  await human.append({
    type: "asset.registered",
    aggregate: { type: "asset", id: "asset-pump-1" },
    payload: { name: "Chilled water pump P-1", kind: "pump", siteId: "s1" },
  });
  await human.append({
    type: "asset.registered",
    aggregate: { type: "asset", id: "asset-fan-2" },
    payload: { name: "Exhaust fan F-2", kind: "fan", siteId: "s1" },
  });
  await human.append({
    type: "incident.declared",
    aggregate: { type: "incident", id: "inc-1" },
    payload: { title: "P-1 loud bearing noise", severity: 3, assetId: "asset-pump-1" },
  });
  const agent = await open(AGENT.signer, AGENT.actor);
  await sync(human, agent);
  return { human, agent };
}

/** Rising SIMULATED vibration on P-1: crosses the warning threshold, heading for critical. */
export function vibration(now: number): TelemetrySeries {
  const points = Array.from({ length: 60 }, (_, i) => ({
    t: now - (59 - i) * 60_000,
    v: 4000 + i * 60,
  }));
  return {
    streamId: "pump-1.vibration",
    assetId: "asset-pump-1",
    metric: "vibration",
    unit: "mm/s",
    points,
    simulated: true,
    thresholds: { warn: 6000, crit: 9000, direction: "above" },
  };
}

export function alerts(now: number): AlertData[] {
  return [
    {
      id: "al-1",
      assetId: "asset-pump-1",
      entityId: "pump-1",
      streamId: "pump-1.vibration",
      ruleId: "vibration-warn",
      severity: "warn",
      detail: "vibration above 6.00 mm/s",
      raisedAt: now - 5 * 60_000,
      open: true,
      simulated: true,
    },
  ];
}

export function port(k: Kernel, extra: Partial<DataPort> = {}): DataPort {
  const now = T0 + 3_600_000;
  return kernelDataPort(k, {
    telemetryNow: () => now,
    alerts: (q) =>
      Promise.resolve(alerts(now).filter((a) => !q.assetId || a.assetId === q.assetId)),
    telemetry: (q) => Promise.resolve(q.assetId === "asset-pump-1" ? [vibration(now)] : []),
    evidence: (q) =>
      Promise.resolve(
        q.incidentId === "inc-1" || q.assetId === "asset-pump-1"
          ? [
              {
                id: "e".repeat(64),
                name: "bearing.jpg",
                target: "incident:inc-1",
                sha256: "e".repeat(64),
                verification: "verified" as const,
                recordedBy: "olu",
              },
            ]
          : [],
      ),
    ...extra,
  });
}

export type Script = (
  agent: string,
  req: ChatRequest,
  call: number,
) => string | Error | Promise<string>;

/** Scripted model. `agent` is taken from the system prompt's "Role:" line. */
export class ScriptedProvider implements ChatProvider {
  calls: { agent: string; user: string }[] = [];
  readonly info: ProviderInfo;
  constructor(
    private readonly script: Script,
    info: Partial<ProviderInfo> = {},
  ) {
    this.info = {
      id: "scripted",
      kind: "local",
      api: "openai",
      model: "test-double",
      host: "127.0.0.1",
      ...info,
    };
  }
  async complete(req: ChatRequest): Promise<ChatResponse> {
    const agent = (/Role: (\w+)/.exec(req.system)?.[1] ?? "?").toLowerCase();
    this.calls.push({ agent, user: req.user });
    const out = await this.script(agent, req, this.calls.length);
    if (out instanceof Error) throw out;
    return {
      text: out,
      tokensIn: Math.ceil((req.system.length + req.user.length) / 4),
      tokensOut: Math.ceil(out.length / 4),
      estimated: false,
      model: "test-double",
    };
  }
}

export const down = () => new ProviderError("unavailable", "connect ECONNREFUSED 127.0.0.1:11434");

/** Extract the telemetry ref offered to the model (refs are window-specific). */
export const telemetryRef = (user: string): string =>
  /ref="(telemetry:[^"]+)"/.exec(user)?.[1] ?? "telemetry:missing";

/** A competent, well-behaved model for the equipment scenario. */
export const goodModel: Script = (agent, req) => {
  const tel = telemetryRef(req.user);
  if (agent === "investigator")
    return JSON.stringify({
      timeline: [
        { at: T0, text: "Bearing noise reported and incident declared.", refs: ["incident:inc-1"] },
        { at: T0 + 3_300_000, text: "Vibration warning alert raised.", refs: ["alert:al-1"] },
      ],
      claims: [
        {
          kind: "observation",
          statement:
            "Vibration on P-1 has risen steadily over the last hour (SIMULATED telemetry).",
          refs: [tel],
        },
        {
          kind: "hypothesis",
          statement: "Bearing wear is the most likely cause of the rising vibration.",
          refs: [tel, "incident:inc-1"],
          confidence: "medium",
        },
        {
          kind: "uncertainty",
          statement: "No maintenance history for P-1 was available.",
          refs: [],
        },
      ],
    });
  if (agent === "strategist")
    return JSON.stringify({
      plan: [
        { text: "Switch chilled water load to the standby pump.", refs: ["asset:asset-pump-1"] },
        { text: "Inspect P-1 bearings and lubrication.", refs: ["incident:inc-1", tel] },
      ],
      claims: [
        {
          kind: "recommendation",
          statement: "Inspect P-1 before vibration reaches the critical threshold.",
          refs: [tel],
        },
      ],
    });
  if (agent === "coordinator")
    return JSON.stringify({
      proposals: [
        {
          action: {
            kind: "create_work_order",
            assetId: "asset-pump-1",
            title: "Inspect P-1 bearings",
            description: "Rising vibration and bearing noise. Inspect bearings and lubrication.",
            priority: "high",
          },
          rationale: "Vibration is trending toward the critical threshold.",
          refs: ["asset:asset-pump-1", tel],
        },
        {
          action: {
            kind: "add_incident_note",
            incidentId: "inc-1",
            text: "GhostMind: vibration trend suggests bearing wear; inspection proposed.",
          },
          rationale: "Keep the incident record current.",
          refs: ["incident:inc-1"],
        },
      ],
    });
  return "{}";
};

export class RecordingExecutor implements ActionExecutor {
  done: { action: Action; proposalId: string }[] = [];
  execute(action: Action, ctx: { proposalId: string }) {
    if (!this.done.some((d) => d.proposalId === ctx.proposalId))
      this.done.push({ action, proposalId: ctx.proposalId });
    return Promise.resolve({
      resultRef: `${action.kind}:${ctx.proposalId}`,
      detail: "recorded by test executor",
    });
  }
}

/** Monotonic test clock advanced by every read. */
export function monotonic(step = 5): () => number {
  let t = 0;
  return () => (t += step);
}

export function mind(
  f: Fixture,
  providers: ChatProvider[],
  o: { store?: MemoryCheckpointStore; port?: DataPort; now?: () => number } = {},
): GhostMind {
  return new GhostMind({
    kernel: f.agent,
    deviceId: AGENT.signer.deviceId,
    actor: AGENT.actor,
    port: o.port ?? port(f.agent),
    providers: () => providers,
    checkpoints: o.store ?? new MemoryCheckpointStore(),
    now: o.now ?? monotonic(),
    onError: (id, e) => {
      throw new Error(`run ${id} failed: ${(e as Error).stack ?? String(e)}`);
    },
  });
}
