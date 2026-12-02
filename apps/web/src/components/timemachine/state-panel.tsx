"use client";
import { useMemo } from "react";
import { STATE_COLORS } from "@ghostrelay/twinforge";
import { authorityAt, type HistoricalState, type ResolvedCut } from "@ghostrelay/timemachine";
import { Badge, Card, Notice } from "@/components/ui";
import type { TwinLensView } from "@/lib/timemachine/twin-lens";
import { iso } from "./common";

/** Retention of raw telemetry on this device (twin runtime). Older readings are regenerated, never stored. */
export const TELEMETRY_WINDOW_MIN = 30;

export function StatePanel({
  resolved,
  state,
  twin,
  twinClock,
  anchors,
  assetId,
  onAsset,
  suspectMode,
}: {
  resolved: ResolvedCut;
  state: HistoricalState;
  twin: TwinLensView;
  twinClock: number;
  anchors: Record<string, string>;
  assetId: string;
  onAsset: (id: string) => void;
  suspectMode: "exclude" | "include";
}) {
  const auth = useMemo(() => authorityAt(resolved, anchors), [resolved, anchors]);
  const sem = resolved.semantics;
  const entities = [...twin.model.entities.values()].sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const counts = ["rm_assets", "rm_tasks", "rm_incidents", "rm_inspections"].map(
    (t) => [t.replace("rm_", ""), state.rows(t).length] as const,
  );
  const stateOf = (id: string) => twin.states.get(id);
  return (
    <Card title="State at this cut">
      <div className="flex flex-col gap-4 text-sm" data-testid="tm-state">
        <div
          className="rounded border border-border bg-background/60 p-3"
          data-testid="tm-semantics"
        >
          <p className="font-medium">
            {sem.label}{" "}
            <Badge tone={sem.stableUnderLateEvents ? "accepted" : "pending"}>
              {sem.stableUnderLateEvents
                ? "stable under late events"
                : "can change when late events arrive"}
            </Badge>
          </p>
          <p className="text-xs text-muted">{sem.note}</p>
          <p className="mt-1 text-xs text-muted">
            {resolved.events.length} events in the cut, {resolved.foldable.length} folded
            {state.meta.usedCheckpoint !== null
              ? `, started from checkpoint at ${String(state.meta.usedCheckpoint)} (folded ${String(state.meta.foldedEvents)} after it)`
              : ", folded from empty"}
            . Hash <span className="font-mono">{state.stateHash().slice(0, 12)}</span>
            {resolved.unknownReceipt > 0 &&
              `. ${String(resolved.unknownReceipt)} events have no receipt time and are excluded.`}
          </p>
          {state.meta.failure && (
            <p role="alert" className="text-xs text-bad">
              Projector {state.meta.failure.projector} stopped at event{" "}
              {state.meta.failure.event.slice(0, 8)}: {state.meta.failure.error}
            </p>
          )}
        </div>

        {resolved.suspectInCut.length > 0 && (
          <Notice>
            {resolved.suspectInCut.length} event(s) in this cut were later classified SUSPECT (red
            in the list).{" "}
            {suspectMode === "exclude"
              ? "They are excluded from this state, as in the live system today."
              : "They are included: this is how the state looked before they were doubted."}
          </Notice>
        )}

        <div>
          <h3 className="font-medium">Operational records</h3>
          <p className="text-xs text-muted" data-testid="tm-counts">
            {counts.map(([n, c]) => `${String(c)} ${n}`).join(", ")}
          </p>
        </div>

        <div>
          <h3 className="flex flex-wrap items-center gap-2 font-medium">
            Digital twin at twin clock {twinClock ? iso(twinClock) : "(no twin events)"}
          </h3>
          <p className="text-xs text-muted">
            {twin.limits.join(" ")} Raw telemetry is kept {String(TELEMETRY_WINDOW_MIN)} minutes on
            this device; older readings are not part of any reconstruction.
          </p>
          {entities.length === 0 ? (
            <p className="mt-2 text-xs text-muted">No twin entities exist at this cut.</p>
          ) : (
            <>
              <p className="mt-1 text-xs" data-testid="tm-twin-summary">
                {twin.failed.length} failed, {twin.impacted.length} impacted, {twin.degraded.length}{" "}
                degraded, {twin.criticalDown.length} critical down, {twin.pendingTriggers.length}{" "}
                trigger(s) awaiting a decision.
              </p>
              <div className="mt-2 max-h-64 overflow-auto rounded border border-border">
                <table className="w-full text-left text-xs" data-testid="tm-twin-table">
                  <thead className="sticky top-0 bg-panel text-muted">
                    <tr>
                      <th className="p-1">Entity</th>
                      <th className="p-1">State</th>
                      <th className="p-1">Why</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entities.map((e) => {
                      const s = stateOf(e.id);
                      const down = twin.impacted.includes(e.id);
                      const color = down
                        ? STATE_COLORS.impacted
                        : STATE_COLORS[s?.state ?? "unknown"];
                      return (
                        <tr
                          key={e.id}
                          className={`cursor-pointer border-t border-border hover:bg-border/40 ${assetId === e.id ? "bg-border/60" : ""}`}
                          onClick={() => onAsset(assetId === e.id ? "" : e.id)}
                          aria-selected={assetId === e.id}
                        >
                          <td className="p-1">
                            {e.tag} {e.name}
                          </td>
                          <td className="p-1">
                            <span
                              className="mr-1 inline-block h-2 w-2 rounded-full"
                              style={{ background: color }}
                              aria-hidden="true"
                            />
                            {down ? "impacted" : (s?.state ?? "unknown")}
                          </td>
                          <td className="p-1 text-muted">
                            {down
                              ? `via ${(s?.impactedBy ?? []).slice(0, 3).join(" > ")}`
                              : (s?.reasons[0] ?? "")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-xs text-muted">
                Click an entity to filter the timeline to it.
              </p>
            </>
          )}
        </div>

        <div>
          <h3 className="font-medium">Authority at this cut</h3>
          <ul className="mt-1 text-xs" data-testid="tm-authority">
            {auth.members.map((m) => (
              <li key={m.device}>
                {m.device.slice(0, 8)} {m.state === "anchor" ? "(trust anchor)" : ""}{" "}
                <span className="text-muted">acts as</span>{" "}
                {m.state === "removed" ? "removed" : m.roles.join(", ") || "no roles"}
              </li>
            ))}
          </ul>
          {auth.suspectEvents.length > 0 && (
            <p className="mt-1 text-xs text-bad">
              Suspect:{" "}
              {auth.suspectEvents
                .map((s) => `${s.type} by ${s.actor}`)
                .slice(0, 4)
                .join("; ")}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
