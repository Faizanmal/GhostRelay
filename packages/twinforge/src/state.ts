import { asText } from "@ghostrelay/kernel/core";
/**
 * Operational state derivation (R4.5). Precedence: maintenance > failed > degraded > unknown > nominal.
 * Entities without streams are `unmonitored`. Missing or stale telemetry yields `unknown`, never a guess.
 * `impacted` is an overlay from failed upstream entities and does not change an entity's own state.
 */
import type { Row } from "@ghostrelay/kernel/core";
import { dependencyGraph, rootCauses, type DependencyGraph } from "./graph";
import type { TwinModel } from "./model";

export const OPERATIONAL_STATES = [
  "nominal",
  "degraded",
  "failed",
  "unknown",
  "maintenance",
  "unmonitored",
] as const;
export type OperationalState = (typeof OPERATIONAL_STATES)[number];

export interface OpenAlert {
  key: string;
  entityId: string;
  streamId: string;
  ruleId: string;
  severity: "warn" | "crit" | "stale";
  detail: string;
  raisedAt: number;
  simulated: boolean;
}

export interface EntityStatus {
  state: OperationalState;
  reasons: string[];
  /** Streams without a reading within the staleness window. */
  staleStreams: string[];
  simulated: boolean;
  impactedBy: string[] | null;
}

export interface DeriveInput {
  model: TwinModel;
  openAlerts: readonly OpenAlert[];
  /** Latest reading time per stream at or before tRef (null: none). */
  lastReading: (streamId: string) => number | null;
  /** Whether the latest reading of a stream is simulated (all readings in this release are). */
  simulatedStream: (streamId: string) => boolean;
  tRef: number;
  staleMs: number;
  graph?: DependencyGraph;
}

export function openAlertsFrom(rows: readonly Row[]): OpenAlert[] {
  return rows
    .filter((r) => r["open"] === true)
    .map((r) => ({
      key: r.id,
      entityId: asText(r["entityId"]),
      streamId: asText(r["streamId"]),
      ruleId: asText(r["ruleId"]),
      severity: asText(r["severity"]) as OpenAlert["severity"],
      detail: asText(r["detail"]),
      raisedAt: Number(r["raisedAt"]),
      simulated: r["simulated"] === true,
    }));
}

export function deriveStates(input: DeriveInput): Map<string, EntityStatus> {
  const { model, tRef, staleMs } = input;
  const byEntity = new Map<string, OpenAlert[]>();
  for (const a of input.openAlerts)
    byEntity.set(a.entityId, [...(byEntity.get(a.entityId) ?? []), a]);
  const out = new Map<string, EntityStatus>();
  for (const e of model.entities.values()) {
    const alerts = byEntity.get(e.id) ?? [];
    const staleStreams = e.streams
      .map((s) => s.streamId)
      .filter((sid) => {
        const last = input.lastReading(sid);
        return last === null || tRef - last > staleMs;
      });
    const simulated = e.streams.some((s) => input.simulatedStream(s.streamId));
    const reasons: string[] = [];
    let state: OperationalState;
    const assertion = e.assertion && e.assertion.expiresAt > tRef ? e.assertion : null;
    const crit = alerts.filter((a) => a.severity === "crit");
    const warn = alerts.filter((a) => a.severity === "warn");
    if (assertion) {
      state = assertion.state as OperationalState;
      reasons.push(`asserted by ${assertion.by}: ${assertion.reason}`);
    } else if (e.streams.length === 0) {
      state = "unmonitored";
    } else if (crit.length) {
      state = "failed";
    } else if (warn.length) {
      state = "degraded";
    } else if (staleStreams.length) {
      state = "unknown";
      reasons.push(
        staleStreams.length === e.streams.length
          ? "no recent telemetry"
          : `no recent telemetry on ${staleStreams.join(", ")}`,
      );
    } else {
      state = "nominal";
    }
    for (const a of [...crit, ...warn]) reasons.push(a.detail);
    out.set(e.id, { state, reasons, staleStreams, simulated, impactedBy: null });
  }
  const g = input.graph ?? dependencyGraph(model);
  const failed = [...out.entries()].filter(([, s]) => s.state === "failed").map(([id]) => id);
  const r = rootCauses(g, failed);
  for (const [id, entry] of r.impacted) {
    const st = out.get(id);
    if (st) st.impactedBy = entry.path;
  }
  return out;
}

export const STATE_COLORS: Record<OperationalState | "impacted", string> = {
  nominal: "#22c55e",
  degraded: "#f59e0b",
  failed: "#ef4444",
  unknown: "#94a3b8",
  maintenance: "#3b82f6",
  unmonitored: "#475569",
  impacted: "#f97316",
};
