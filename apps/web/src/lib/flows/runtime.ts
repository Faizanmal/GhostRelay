"use client";

/**
 * Browser FlowEngine runtime (ADR 0025) on the field node's ledger. Local actions go through FieldOps commands,
 * notifications are stored locally, HTTP and AI use the browser's fetch with a device allowlist.
 * Connectivity: the browser's online state plus manual overrides (to demonstrate and test offline behavior).
 */
import { execute as executeFieldOps } from "@ghostrelay/fieldops";
import {
  FlowRuntime,
  aiConnector,
  httpConnector,
  knowledgeConnector,
  localConnectors,
  type AiEndpoint,
  type Connectivity,
  type FetchLike,
  type FlowContext,
  type LocalActions,
  type Locality,
} from "@ghostrelay/flowengine";
import type { Runtime } from "@/lib/field/runtime";
import { lookupForLocal } from "@/lib/knowledge/runtime";

export interface FlowSettings {
  /** Manual overrides: "auto" follows the browser, "down" forces unavailable. */
  cloud: "auto" | "down";
  edge: "up" | "down";
  ai: { edge: AiEndpoint | null; cloud: AiEndpoint | null };
  allowedOrigins: string[];
}

export interface LocalNotification {
  id: string;
  title: string;
  body: string;
  level: string;
  at: number;
}

const DEFAULTS: FlowSettings = {
  cloud: "auto",
  edge: "down",
  ai: { edge: null, cloud: null },
  allowedOrigins: [],
};

export class BrowserConnectivity implements Connectivity {
  private listeners = new Set<() => void>();
  constructor(private readonly settings: () => FlowSettings) {
    window.addEventListener("online", () => this.emit());
    window.addEventListener("offline", () => this.emit());
  }
  available(l: Locality): boolean {
    const s = this.settings();
    if (l === "offline") return true;
    if (l === "edge") return s.edge === "up";
    return s.cloud === "auto" && navigator.onLine;
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(): void {
    for (const f of this.listeners) f();
  }
}

const browserFetch: FetchLike = async (url, init) => {
  const r = await fetch(url, {
    ...init,
    credentials: "omit",
    mode: "cors",
    referrerPolicy: "no-referrer",
  });
  return { status: r.status, headers: r.headers, body: r.body };
};

export class FlowApp {
  readonly runtime: FlowRuntime;
  readonly connectivity: BrowserConnectivity;
  private settingsValue: FlowSettings;
  private listeners = new Set<() => void>();

  private constructor(readonly field: Runtime) {
    this.settingsValue = this.loadSettings();
    this.connectivity = new BrowserConnectivity(() => this.settingsValue);
    const k = field.kernel;
    const actions: LocalActions = {
      createTask: async (i) => {
        if (k.get("rm_tasks", i.id)) return { id: i.id, existed: true };
        const assetId = i.assetId && k.get("rm_assets", i.assetId) ? i.assetId : null;
        const siteId = k.rows("rm_sites")[0]?.id;
        await executeFieldOps(field.ops, {
          op: "task.create",
          taskId: i.id,
          title: i.title,
          assetId,
          priority: i.priority as "normal",
          ...(siteId ? { siteId } : {}),
        });
        return { id: i.id, existed: false };
      },
      declareIncident: async (i) => {
        if (k.get("rm_incidents", i.id)) return { id: i.id, existed: true };
        const assetId = i.assetId && k.get("rm_assets", i.assetId) ? i.assetId : null;
        await executeFieldOps(field.ops, {
          op: "incident.declare",
          incidentId: i.id,
          title: i.title,
          severity: i.severity,
          assetId,
        });
        return { id: i.id, existed: false };
      },
      notify: (i) => {
        const list = this.notifications();
        if (!list.some((n) => n.id === i.id)) {
          list.unshift({ ...i, at: Date.now() });
          localStorage.setItem(this.key("notifications"), JSON.stringify(list.slice(0, 100)));
          if ("Notification" in window && Notification.permission === "granted")
            new Notification(i.title, { body: i.body.slice(0, 200), tag: i.id });
        }
        this.emit();
        return Promise.resolve();
      },
    };
    this.runtime = new FlowRuntime({
      ledger: k,
      deviceId: field.signer.deviceId,
      connectivity: this.connectivity,
      tickMs: 1000,
      connectors: [
        ...localConnectors(actions),
        httpConnector({
          fetch: browserFetch,
          allowedOrigins: () => this.settingsValue.allowedOrigins,
        }),
        knowledgeConnector({
          search: async (q) => {
            const r = await lookupForLocal(field.meta.ws, {
              query: q.query,
              limit: q.limit,
              source: q.source,
              collection: q.collection,
            });
            if (r.source === "none" && r.note) throw new Error(r.note);
            return r.passages.map((p) => ({
              ref: `knowledge:${p.chunkId}`,
              title: p.title,
              heading: p.heading,
              version: p.version,
              text: p.text,
            }));
          },
        }),
        aiConnector({
          fetch: browserFetch,
          endpoint: (loc) =>
            loc === "cloud" ? this.settingsValue.ai.cloud : this.settingsValue.ai.edge,
        }),
      ],
    });
    this.runtime.subscribe(() => this.emit());
  }

  static open(field: Runtime): FlowApp {
    const existing = apps.get(field.meta.ws);
    if (existing) return existing;
    const app = new FlowApp(field);
    apps.set(field.meta.ws, app);
    app.runtime.start();
    return app;
  }

  private key(k: string): string {
    return `ghostrelay-flows-${k}:${this.field.meta.ws}`;
  }

  private loadSettings(): FlowSettings {
    try {
      return {
        ...DEFAULTS,
        ...(JSON.parse(
          localStorage.getItem(this.key("settings")) ?? "{}",
        ) as Partial<FlowSettings>),
      };
    } catch {
      return DEFAULTS;
    }
  }

  get settings(): FlowSettings {
    return this.settingsValue;
  }

  /** Device settings (not ledger data). API keys stay in this browser's storage and are never synced. */
  updateSettings(patch: Partial<FlowSettings>): void {
    this.settingsValue = { ...this.settingsValue, ...patch };
    localStorage.setItem(this.key("settings"), JSON.stringify(this.settingsValue));
    this.connectivity.emit();
    this.emit();
  }

  notifications(): LocalNotification[] {
    try {
      return JSON.parse(
        localStorage.getItem(this.key("notifications")) ?? "[]",
      ) as LocalNotification[];
    } catch {
      return [];
    }
  }

  ctx(): FlowContext {
    return {
      ledger: this.field.kernel,
      deviceId: this.field.signer.deviceId,
      now: () => this.runtime.now(),
    };
  }

  loadDraft(defId: string): unknown {
    try {
      const raw = localStorage.getItem(this.key(`draft:${defId}`));
      return raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
      return null;
    }
  }

  saveDraft(defId: string, graph: unknown): void {
    localStorage.setItem(this.key(`draft:${defId}`), JSON.stringify(graph));
  }

  dropDraft(defId: string): void {
    localStorage.removeItem(this.key(`draft:${defId}`));
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const f of this.listeners) f();
  }
}

const apps = new Map<string, FlowApp>();
