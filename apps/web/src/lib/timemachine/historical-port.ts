/**
 * GhostMind data port over a reconstructed state (requirements R12.1). GhostMind's tools read through this
 * port, so every record an assistant can cite is as of the selected cut. Read-only: the port has no write path.
 * Telemetry is not part of the ledger, so it is empty and the assistant is told so.
 */
import { asText, verifyIntegrity, type Row } from "@ghostrelay/kernel/core";
import type { AlertData, DataPort, IncidentData, TaskData } from "@ghostrelay/mind";
import type { HistoricalState, PreparedEvent } from "@ghostrelay/timemachine";

const s = (v: unknown): string => (typeof v === "string" ? v : "");

export interface HistoricalPortOptions {
  state: HistoricalState;
  /** Timeline events inside the cut (any status). */
  events: readonly PreparedEvent[];
  /** Twin clock at the cut, used as the telemetry "now". */
  twinClock: number;
  knowledge?: DataPort["knowledge"];
}

export function historicalDataPort(o: HistoricalPortOptions): DataPort {
  const { state } = o;
  const physicalOf = new Map<string, string | null>(
    state
      .rows("tw_entities")
      .map((r) => [r.id, typeof r["physicalAssetId"] === "string" ? r["physicalAssetId"] : null]),
  );
  const rows = (table: string): Row[] => state.rows(table);
  const port: DataPort = {
    assets: (q) =>
      Promise.resolve(
        rows("rm_assets")
          .filter((r) => (!q.assetId || r.id === q.assetId) && (!q.siteId || r["siteId"] === q.siteId))
          .slice(0, 50)
          .map((r) => ({
            id: r.id,
            name: s(r["name"]),
            kind: s(r["kind"]),
            siteId: r["siteId"] ? s(r["siteId"]) : null,
            status: s(r["status"]) || "operational",
            criticality: r["criticality"] ? s(r["criticality"]) : null,
            retired: r["retired"] === true,
          })),
      ),
    incidents: (q) =>
      Promise.resolve(
        rows("rm_incidents")
          .filter(
            (r) =>
              (!q.incidentId || r.id === q.incidentId) &&
              (!q.assetId || r["assetId"] === q.assetId) &&
              (!q.openOnly || !["resolved", "closed"].includes(s(r["state"]))),
          )
          .slice(0, 30)
          .map(
            (r): IncidentData => ({
              id: r.id,
              title: s(r["title"]),
              severity: Number(r["severity"]) || 0,
              state: s(r["state"]),
              assetId: r["assetId"] ? s(r["assetId"]) : null,
              notes: Array.isArray(r["notes"])
                ? (r["notes"] as unknown[]).slice(-10).map((n, i) => ({
                    id: s((n as { noteId?: unknown }).noteId) || String(i),
                    text: s((n as { text?: unknown }).text),
                  }))
                : [],
            }),
          ),
      ),
    tasks: (q) =>
      Promise.resolve(
        rows("rm_tasks")
          .filter((r) => !q.assetId || r["assetId"] === q.assetId)
          .slice(0, 30)
          .map(
            (r): TaskData => ({
              id: r.id,
              title: s(r["title"]),
              state: s(r["state"]),
              priority: s(r["priority"]),
              assetId: r["assetId"] ? s(r["assetId"]) : null,
            }),
          ),
      ),
    alerts: (q) =>
      Promise.resolve(
        rows("tw_alerts")
          .filter((r) => {
            const physical = physicalOf.get(s(r["entityId"])) ?? null;
            return (
              (!q.assetId || physical === q.assetId || s(r["entityId"]) === q.assetId) &&
              (!q.openOnly || r["open"] === true)
            );
          })
          .slice(0, 40)
          .map(
            (r): AlertData => ({
              id: r.id,
              assetId: physicalOf.get(s(r["entityId"])) ?? null,
              entityId: s(r["entityId"]),
              streamId: s(r["streamId"]),
              ruleId: s(r["ruleId"]),
              severity: s(r["severity"]) as AlertData["severity"],
              detail: s(r["detail"]),
              raisedAt: Number(r["raisedAt"]) || 0,
              open: r["open"] === true,
              simulated: r["simulated"] === true,
            }),
          ),
      ),
    // Telemetry is not stored in the ledger; the assistant sees an empty result and must say so.
    telemetry: () => Promise.resolve([]),
    workflows: () => Promise.resolve([]),
    evidence: () => Promise.resolve([]),
    events: (q) =>
      Promise.resolve(
        o.events
          .filter((e) => e.event.header.agg.type === q.aggregateType && e.event.header.agg.id === q.aggregateId)
          .slice(-q.limit)
          .map((e) => ({
            id: e.id,
            type: e.event.header.type,
            actor: e.event.header.actor,
            wall: e.event.header.wall,
            aggregate: `${e.event.header.agg.type}:${e.event.header.agg.id}`,
            // Re-checked now: hash, payload digest and Ed25519 signature.
            verification: verifyIntegrity(e.event) ? ("invalid" as const) : ("verified" as const),
            ledgerStatus: e.status,
            summary: asText(JSON.stringify(e.event.payload)).slice(0, 300),
          })),
      ),
    telemetryNow: () => o.twinClock,
  };
  if (o.knowledge) port.knowledge = o.knowledge;
  return port;
}
