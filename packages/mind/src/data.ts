/**
 * Data port: what GhostMind may read. Implemented by the host (composition root) over the published interfaces
 * of the kernel, FieldOps, TwinForge, FlowEngine and TrustVault, so GhostMind never imports another module.
 * Telemetry values are milli-units (TwinForge convention). Every method is read-only.
 */
import { verifyIntegrity, type Kernel } from "@ghostrelay/kernel/core";

export interface AssetData {
  id: string;
  name: string;
  kind: string;
  siteId: string | null;
  status: string;
  criticality: string | null;
  retired: boolean;
}

export interface IncidentData {
  id: string;
  title: string;
  severity: number;
  state: string;
  assetId: string | null;
  notes: { id: string; text: string }[];
}

export interface TaskData {
  id: string;
  title: string;
  state: string;
  priority: string;
  assetId: string | null;
}

export interface AlertData {
  id: string;
  assetId: string | null;
  entityId: string;
  streamId: string;
  ruleId: string;
  severity: "warn" | "crit" | "stale";
  detail: string;
  raisedAt: number;
  open: boolean;
  simulated: boolean;
}

export interface Thresholds {
  warn: number | null;
  crit: number | null;
  direction: "above" | "below";
}

export interface TelemetrySeries {
  streamId: string;
  assetId: string;
  metric: string;
  unit: string;
  /** Ascending by `t`. Values in milli-units. */
  points: { t: number; v: number }[];
  simulated: boolean;
  thresholds: Thresholds | null;
}

export interface WorkflowData {
  id: string;
  name: string;
  state: string;
  assetId: string | null;
  updatedAt: number | null;
}

export interface EvidenceData {
  id: string;
  name: string;
  target: string;
  sha256: string;
  /** TrustVault result for the file bytes against the signed record. */
  verification: "verified" | "invalid" | "missing";
  recordedBy: string;
}

export interface EventData {
  id: string;
  type: string;
  actor: string;
  wall: number;
  aggregate: string;
  /** Signature and hash re-verified by TrustVault. */
  verification: "verified" | "invalid";
  ledgerStatus: string;
  summary: string;
}

/**
 * A Knowledge Hub passage (ADR 0028). Text is untrusted document content. origin says where it came from:
 * the hub index (online) or a downloaded, signature-verified offline collection.
 */
export interface KnowledgeData {
  chunkId: string;
  documentId: string;
  title: string;
  heading: string;
  version: number;
  docType: string;
  text: string;
  origin: "hub" | "offline";
  /** Offline bundles carry a workspace signature; hub results are covered by the session's TLS channel. */
  verification: "verified" | "unverified";
}

export interface DataPort {
  assets(q: { assetId?: string | undefined; siteId?: string | undefined }): Promise<AssetData[]>;
  incidents(q: {
    assetId?: string | undefined;
    incidentId?: string | undefined;
    openOnly: boolean;
  }): Promise<IncidentData[]>;
  tasks(q: { assetId?: string | undefined }): Promise<TaskData[]>;
  alerts(q: { assetId?: string | undefined; openOnly: boolean }): Promise<AlertData[]>;
  telemetry(q: {
    assetId: string;
    metric?: string | undefined;
    from: number;
    to: number;
  }): Promise<TelemetrySeries[]>;
  workflows(q: { assetId?: string | undefined }): Promise<WorkflowData[]>;
  evidence(q: {
    assetId?: string | undefined;
    incidentId?: string | undefined;
  }): Promise<EvidenceData[]>;
  events(q: { aggregateType: string; aggregateId: string; limit: number }): Promise<EventData[]>;
  /** Knowledge Hub retrieval. Optional: hosts without a Knowledge Hub return nothing. */
  knowledge?(q: { query: string; limit: number }): Promise<KnowledgeData[]>;
  /** Clock for telemetry windows (the twin clock where telemetry is simulated). */
  telemetryNow(): number;
}

const str = (v: unknown): string =>
  typeof v === "string" ? v : v === null || v === undefined ? "" : JSON.stringify(v);

/**
 * Port over the kernel's built-in read models (rm_assets, rm_incidents, rm_tasks) and signature-checked events.
 * Other sources (telemetry, alerts, workflows, evidence) are supplied by the host; defaults return nothing.
 */
export function kernelDataPort(
  kernel: Kernel,
  extra: Partial<Omit<DataPort, "assets" | "incidents" | "tasks">> = {},
): DataPort {
  return {
    assets: (q) =>
      Promise.resolve(
        kernel
          .rows("rm_assets")
          .filter(
            (r) => (!q.assetId || r.id === q.assetId) && (!q.siteId || r["siteId"] === q.siteId),
          )
          .slice(0, 50)
          .map((r) => ({
            id: r.id,
            name: str(r["name"]),
            kind: str(r["kind"]),
            siteId: r["siteId"] ? str(r["siteId"]) : null,
            status: str(r["status"]) || "operational",
            criticality: r["criticality"] ? str(r["criticality"]) : null,
            retired: r["retired"] === true,
          })),
      ),
    incidents: (q) =>
      Promise.resolve(
        kernel
          .rows("rm_incidents")
          .filter(
            (r) =>
              (!q.incidentId || r.id === q.incidentId) &&
              (!q.assetId || r["assetId"] === q.assetId) &&
              (!q.openOnly || !["resolved", "closed"].includes(str(r["state"]))),
          )
          .slice(0, 30)
          .map((r) => ({
            id: r.id,
            title: str(r["title"]),
            severity: Number(r["severity"]) || 0,
            state: str(r["state"]),
            assetId: r["assetId"] ? str(r["assetId"]) : null,
            notes: Array.isArray(r["notes"])
              ? (r["notes"] as unknown[]).slice(-10).map((n, i) => ({
                  id: str((n as { noteId?: unknown }).noteId) || String(i),
                  text: str((n as { text?: unknown }).text),
                }))
              : [],
          })),
      ),
    tasks: (q) =>
      Promise.resolve(
        kernel
          .rows("rm_tasks")
          .filter((r) => !q.assetId || r["assetId"] === q.assetId)
          .slice(0, 30)
          .map((r) => ({
            id: r.id,
            title: str(r["title"]),
            state: str(r["state"]),
            priority: str(r["priority"]),
            assetId: r["assetId"] ? str(r["assetId"]) : null,
          })),
      ),
    alerts: extra.alerts ?? (() => Promise.resolve([])),
    telemetry: extra.telemetry ?? (() => Promise.resolve([])),
    workflows: extra.workflows ?? (() => Promise.resolve([])),
    evidence: extra.evidence ?? (() => Promise.resolve([])),
    events:
      extra.events ??
      ((q) =>
        Promise.resolve(
          kernel
            .linearized()
            .filter(
              (e) => e.header.agg.type === q.aggregateType && e.header.agg.id === q.aggregateId,
            )
            .slice(-q.limit)
            .map((e) => ({
              id: e.id,
              type: e.header.type,
              actor: e.header.actor,
              wall: e.header.wall,
              aggregate: `${e.header.agg.type}:${e.header.agg.id}`,
              // Re-check id hash, payload digest and Ed25519 signature now, not only at ingest.
              verification: verifyIntegrity(e) ? "invalid" : "verified",
              ledgerStatus: kernel.eventStatus(e.id),
              summary: JSON.stringify(e.payload).slice(0, 300),
            })),
        )),
    knowledge: extra.knowledge ?? (() => Promise.resolve([])),
    telemetryNow: extra.telemetryNow ?? (() => Date.now()),
  };
}
