"use client";

/**
 * Browser host for GhostMind (ADR 0027). Composition root: adapts FieldOps, TwinForge, FlowEngine and the
 * evidence store to GhostMind's data port, so the module itself imports none of them.
 *
 * Identity: the agent runs as its own device (a separate WebCrypto key, role `agent` only) with its own kernel
 * database, synced in-process with this browser's field kernel. People decide and execute on the field kernel
 * with their own key. Provider settings (including API keys) are device settings in localStorage: never synced,
 * never written to the ledger, logs or checkpoints.
 */
import {
  DexiePersistence,
  Kernel,
  asText,
  b64uDecode,
  type Row,
  type Signer,
} from "@ghostrelay/kernel/core";
import {
  evidenceFileState,
  evidenceFor,
  execute as executeFieldOps,
  fieldOpsRegistry,
  listWorkOrders,
} from "@ghostrelay/fieldops";
import { FLOW_EVENTS } from "@ghostrelay/flowengine";
import {
  METRICS,
  TWIN_EVENTS,
  buildModel,
  rulesFor,
  type Kind,
  type Metric,
} from "@ghostrelay/twinforge";
import {
  GhostMind,
  MIND_EVENTS,
  ProviderConfigSchema,
  createProvider,
  kernelDataPort,
  type Action,
  type ActionExecutor,
  type AlertData,
  type ChatProvider,
  type DataPort,
  type ProviderConfig,
  type TelemetrySeries,
} from "@ghostrelay/mind";
import { DexieCheckpointStore } from "@ghostrelay/mind/dexie";
import {
  generateDeviceKey,
  loadDeviceKey,
  saveDeviceKey,
  signBytes,
  type StoredDeviceKey,
} from "@/lib/device-key";
import type { Runtime } from "@/lib/field/runtime";
import { lookupForLocal } from "@/lib/knowledge/runtime";
import { openTwin, type TwinRuntime } from "@/lib/twin/runtime";

export const AGENT_ACTOR = "ghostmind";

function signerFor(key: StoredDeviceKey): Signer {
  return { deviceId: key.publicKey, sign: async (m) => b64uDecode(await signBytes(key, m)) };
}

async function agentKey(ws: string): Promise<StoredDeviceKey> {
  const slot = `mind-agent:${ws}`;
  const existing = await loadDeviceKey(slot);
  if (existing) return existing;
  const key = await generateDeviceKey(slot);
  await saveDeviceKey(key);
  return key;
}

/** Deterministic, short record ids derived from the proposal id (makes execution idempotent). */
const derivedId = (prefix: string, proposalId: string) => `${prefix}-${proposalId.slice(3, 19)}`;

class FieldOpsExecutor implements ActionExecutor {
  constructor(private readonly field: Runtime) {}
  async execute(action: Action, ctx: { proposalId: string }) {
    const k = this.field.kernel;
    const siteId = k.rows("rm_sites")[0]?.id;
    switch (action.kind) {
      case "create_work_order": {
        const id = derivedId("wo", ctx.proposalId);
        if (!k.get("fo_workorders", id))
          await executeFieldOps(this.field.ops, {
            op: "workorder.create",
            workOrderId: id,
            title: action.title,
            description: `${action.description}\n\nProposed by GhostMind and approved by ${this.field.meta.actor}.`,
            priority: action.priority,
            assetId: k.get("rm_assets", action.assetId) ? action.assetId : null,
            ...(siteId ? { siteId } : {}),
            dueDay: null,
            requiresApproval: false,
          });
        return { resultRef: `workorder:${id}`, detail: `work order ${id}` };
      }
      case "create_task": {
        const id = derivedId("task", ctx.proposalId);
        if (!k.get("rm_tasks", id))
          await executeFieldOps(this.field.ops, {
            op: "task.create",
            taskId: id,
            title: action.title,
            assetId: action.assetId && k.get("rm_assets", action.assetId) ? action.assetId : null,
            priority: action.priority,
            ...(siteId ? { siteId } : {}),
          });
        return { resultRef: `task:${id}`, detail: `task ${id}` };
      }
      case "add_incident_note": {
        const row = k.get("rm_incidents", action.incidentId);
        const marker = `[GhostMind ${ctx.proposalId}]`;
        const notes = (row?.["notes"] as { text?: string }[] | undefined) ?? [];
        if (!notes.some((n) => n.text?.includes(marker)))
          await executeFieldOps(this.field.ops, {
            op: "incident.note",
            incidentId: action.incidentId,
            text: `${action.text} ${marker}`,
          });
        return { resultRef: `incident:${action.incidentId}`, detail: "note added" };
      }
      case "declare_incident": {
        const id = derivedId("inc", ctx.proposalId);
        if (!k.get("rm_incidents", id))
          await executeFieldOps(this.field.ops, {
            op: "incident.declare",
            incidentId: id,
            title: action.title,
            severity: action.severity,
            assetId: action.assetId,
          });
        return { resultRef: `incident:${id}`, detail: `incident ${id}` };
      }
    }
  }
}

/** TwinForge, FlowEngine and evidence adapters over the field kernel. All telemetry is SIMULATED. */
function dataPort(field: Runtime, twin: TwinRuntime | null): DataPort {
  const k = field.kernel;
  const model = () => buildModel(k);
  const entityOf = (assetId: string) =>
    [...model().entities.values()].find((e) => e.physicalAssetId === assetId);
  const assetOfEntity = (entityId: string) =>
    model().entities.get(entityId)?.physicalAssetId ?? null;
  const base = kernelDataPort(k, {
    knowledge: async (q) =>
      (await lookupForLocal(field.meta.ws, { query: q.query, limit: q.limit, source: "auto" }))
        .passages,
    telemetryNow: () => (twin && twin.now() > 0 ? twin.now() : Date.now()),
    alerts: (q) =>
      Promise.resolve(
        k
          .rows("tw_alerts")
          .filter((r) => !q.openOnly || r["open"] === true)
          .map((r): AlertData => {
            const sev = asText(r["severity"]);
            return {
              id: r.id,
              assetId: assetOfEntity(asText(r["entityId"])),
              entityId: asText(r["entityId"]),
              streamId: asText(r["streamId"]),
              ruleId: asText(r["ruleId"]),
              severity: sev === "crit" || sev === "stale" ? sev : ("warn" as const),
              detail: asText(r["detail"]),
              raisedAt: Number(r["raisedAt"]) || 0,
              open: r["open"] === true,
              simulated: r["simulated"] !== false,
            };
          })
          .filter((a) => !q.assetId || a.assetId === q.assetId)
          .slice(0, 30),
      ),
    telemetry: async (q) => {
      const e = entityOf(q.assetId);
      if (!e || !twin) return [];
      const out: TelemetrySeries[] = [];
      for (const st of e.streams) {
        if (q.metric && st.metric !== q.metric) continue;
        const readings = await twin.store.range(st.streamId, q.from, q.to);
        const thr = rulesFor(e.kind as Kind, st.metric as Metric).filter(
          (r) => r.detector === "threshold",
        );
        const warn = thr.find((r) => r.severity === "warn");
        const crit = thr.find((r) => r.severity === "crit");
        out.push({
          streamId: st.streamId,
          assetId: q.assetId,
          metric: st.metric,
          unit: METRICS[st.metric as Metric].unit,
          points: readings.map((r) => ({ t: r.t, v: r.v })),
          simulated: readings.every((r) => r.simulated),
          thresholds:
            warn || crit
              ? {
                  warn: warn && "raise" in warn ? warn.raise : null,
                  crit: crit && "raise" in crit ? crit.raise : null,
                  direction: (warn ?? crit)?.direction ?? "above",
                }
              : null,
        });
      }
      return out;
    },
    workflows: (q) =>
      Promise.resolve(
        k
          .rows("wf_instances")
          .map((r) => {
            const trig = ((r["scope"] as Record<string, unknown> | undefined)?.["trigger"] ??
              {}) as Record<string, unknown>;
            const assetId =
              typeof trig["assetId"] === "string"
                ? trig["assetId"]
                : typeof trig["entityId"] === "string"
                  ? assetOfEntity(trig["entityId"])
                  : null;
            return {
              id: r.id,
              name: asText(k.get("wf_definitions", asText(r["defId"]))?.["name"] ?? r["defId"]),
              state: asText(r["status"]),
              assetId,
              updatedAt: Number(r["updatedAt"]) || null,
            };
          })
          .filter((w) => !q.assetId || w.assetId === q.assetId)
          .slice(0, 20),
      ),
    evidence: async (q) => {
      const rows: Row[] = [
        ...(q.assetId ? evidenceFor(k, { type: "asset", id: q.assetId }) : []),
        ...(q.incidentId ? evidenceFor(k, { type: "incident", id: q.incidentId }) : []),
      ];
      const out = [];
      for (const r of rows.slice(0, 20)) {
        const s = await evidenceFileState(field.files, r);
        out.push({
          id: asText(r["sha256"]) || r.id,
          name: asText(r["name"]),
          target: q.incidentId ? `incident:${q.incidentId}` : `asset:${q.assetId ?? ""}`,
          sha256: asText(r["sha256"]),
          verification:
            s.state === "verified"
              ? ("verified" as const)
              : s.state === "corrupt"
                ? ("invalid" as const)
                : ("missing" as const),
          recordedBy: asText(r["by"]),
        });
      }
      return out;
    },
  });
  return {
    ...base,
    assets: async (q) =>
      (await base.assets(q)).map((a) => ({
        ...a,
        criticality: entityOf(a.id)?.criticality ?? a.criticality,
      })),
    tasks: async (q) => [
      ...(await base.tasks(q)),
      ...listWorkOrders(k, q.assetId ? { assetId: q.assetId } : {})
        .slice(0, 20)
        .map((w) => ({
          id: w.id,
          title: asText(w["title"]),
          state: asText(w["status"]),
          priority: asText(w["priority"]),
          assetId: w["assetId"] ? asText(w["assetId"]) : null,
        })),
    ],
  };
}

// ------------------------------------------------------------------ provider settings (device-local)

export interface MindSettings {
  providers: ProviderConfig[];
}

const DEFAULT_SETTINGS: MindSettings = { providers: [] };

export const PROVIDER_PRESETS: Record<string, Omit<ProviderConfig, "id">> = {
  ollama: {
    label: "Ollama on this computer",
    kind: "local",
    api: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.2",
    timeoutMs: 120_000,
    maxOutputTokens: 1500,
    jsonMode: true,
  },
  vllm: {
    label: "vLLM on the local network",
    kind: "edge",
    api: "openai",
    baseUrl: "http://192.168.1.10:8000/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
    timeoutMs: 120_000,
    maxOutputTokens: 1500,
    jsonMode: true,
  },
  openai: {
    label: "OpenAI-compatible cloud API",
    kind: "cloud",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    timeoutMs: 60_000,
    maxOutputTokens: 1500,
    jsonMode: true,
  },
  anthropic: {
    label: "Anthropic API",
    kind: "cloud",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-5",
    timeoutMs: 60_000,
    maxOutputTokens: 1500,
    jsonMode: false,
  },
};

const browserFetch = (url: string, init: RequestInit) => fetch(url, { ...init, mode: "cors" });

export class MindApp {
  readonly mind: GhostMind;
  private settingsValue: MindSettings;
  private listeners = new Set<() => void>();
  private syncing: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  lastError: string | null = null;

  private constructor(
    readonly field: Runtime,
    readonly agent: Kernel,
    readonly agentSigner: Signer,
    twin: TwinRuntime | null,
  ) {
    this.settingsValue = this.loadSettings();
    this.mind = new GhostMind({
      kernel: agent,
      deviceId: agentSigner.deviceId,
      actor: AGENT_ACTOR,
      port: dataPort(field, twin),
      providers: () => this.providers(),
      checkpoints: new DexieCheckpointStore(`gr-mind-checkpoints-${field.meta.ws}`),
      onError: (runId, e) => {
        this.lastError = `${runId}: ${(e as Error).message}`;
        this.emit();
      },
    });
    field.kernel.subscribe(() => this.sync());
    agent.subscribe(() => this.sync());
  }

  static async open(field: Runtime): Promise<MindApp> {
    const existing = apps.get(field.meta.ws);
    if (existing) return existing;
    const p = (async () => {
      const key = await agentKey(field.meta.ws);
      const signer = signerFor(key);
      const agent = await Kernel.open({
        workspaceId: field.meta.ws,
        persistence: new DexiePersistence(`gr-mind-${field.meta.ws}`),
        anchors: field.meta.anchors,
        signer,
        actor: AGENT_ACTOR,
        registry: fieldOpsRegistry().register(...TWIN_EVENTS, ...FLOW_EVENTS, ...MIND_EVENTS),
        projectors: [],
      });
      const twin = await openTwin(field).catch(() => null);
      const app = new MindApp(field, agent, signer, twin);
      app.sync();
      app.timer = setInterval(() => void app.tick(), 2000);
      return app;
    })();
    apps.set(field.meta.ws, p);
    return p;
  }

  /** In-process two-way sync between the person's kernel and the agent's kernel. */
  sync(): void {
    this.syncing = this.syncing.then(async () => {
      const a = this.field.kernel;
      const b = this.agent;
      const toAgent = a.missingFor(b.frontier());
      if (toAgent.length) await b.ingest(toAgent);
      const toField = b.missingFor(a.frontier());
      if (toField.length) await a.ingest(toField);
      this.emit();
    });
  }

  async tick(): Promise<void> {
    await this.syncing;
    try {
      await this.mind.process();
    } catch (e) {
      this.lastError = (e as Error).message;
    }
    this.sync();
  }

  /** Admit this browser's agent key as an AI principal (owners and admins only; signed by the person). */
  async enable(): Promise<void> {
    await this.field.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: this.field.meta.ws },
      payload: {
        device: this.agentSigner.deviceId,
        actor: AGENT_ACTOR,
        roles: ["agent"],
        label: "GhostMind on this device",
      },
    });
    this.sync();
  }

  get settings(): MindSettings {
    return this.settingsValue;
  }

  private key(): string {
    return `ghostrelay-mind-settings:${this.field.meta.ws}`;
  }

  private loadSettings(): MindSettings {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key()) ?? "{}") as Partial<MindSettings>;
      const providers = (raw.providers ?? []).flatMap((p) => {
        const r = ProviderConfigSchema.safeParse(p);
        return r.success ? [r.data] : [];
      });
      return { ...DEFAULT_SETTINGS, providers };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  updateSettings(next: MindSettings): void {
    this.settingsValue = next;
    localStorage.setItem(this.key(), JSON.stringify(next));
    this.emit();
  }

  providers(): ChatProvider[] {
    const out: ChatProvider[] = [];
    for (const c of this.settingsValue.providers) {
      try {
        out.push(createProvider(c, browserFetch));
      } catch {
        // Invalid URL for the declared locality: shown in settings, never used.
      }
    }
    return out;
  }

  executor(): ActionExecutor {
    return new FieldOpsExecutor(this.field);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const f of this.listeners) f();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

const apps = new Map<string, Promise<MindApp>>();
