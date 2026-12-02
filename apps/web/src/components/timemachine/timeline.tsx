"use client";
import { useMemo } from "react";
import {
  AXES,
  PLAYBACK_SPEEDS,
  flagsOf,
  hasAnomaly,
  type Axis,
  type OccurredSource,
  type PlaybackSpeed,
  type Playback,
  type PreparedEvent,
  type PreparedLedger,
} from "@ghostrelay/timemachine";
import { Button, Select } from "@/components/ui";
import { FlagBadges, iso, short } from "./common";

export interface Filters {
  type: string;
  actor: string;
  aggregate: string;
  status: "all" | "suspect";
  anomalies: boolean;
  assetId: string;
}

export const NO_FILTERS: Filters = {
  type: "",
  actor: "",
  aggregate: "",
  status: "all",
  anomalies: false,
  assetId: "",
};

/** Whether an event concerns the selected asset or twin entity. */
export function matchesAsset(
  e: PreparedEvent,
  assetId: string,
  linked: ReadonlySet<string>,
): boolean {
  if (!assetId) return true;
  const h = e.event.header;
  const p = e.event.payload;
  return (
    h.agg.id === assetId ||
    linked.has(h.agg.id) ||
    p["entityId"] === assetId ||
    p["assetId"] === assetId
  );
}

export function applyFilters(
  ledger: PreparedLedger,
  order: readonly PreparedEvent[],
  f: Filters,
  linked: ReadonlySet<string>,
): PreparedEvent[] {
  const t = f.type.trim().toLowerCase();
  const a = f.actor.trim().toLowerCase();
  const g = f.aggregate.trim().toLowerCase();
  return order.filter((e) => {
    const h = e.event.header;
    if (t && !h.type.includes(t)) return false;
    if (a && !h.actor.toLowerCase().includes(a)) return false;
    if (g && !`${h.agg.type}:${h.agg.id}`.toLowerCase().includes(g)) return false;
    if (f.status === "suspect" && e.status !== "SUSPECT") return false;
    if (f.anomalies && !hasAnomaly(flagsOf(ledger, e))) return false;
    return matchesAsset(e, f.assetId, linked);
  });
}

export function Controls(props: {
  pb: Playback;
  tick: number;
  axis: Axis;
  source: OccurredSource | "";
  sources: readonly OccurredSource[];
  onAxis: (a: Axis) => void;
  onSource: (s: OccurredSource | "") => void;
  onChange: () => void;
}) {
  const { pb } = props;
  const act = (fn: () => void) => () => {
    fn();
    props.onChange();
  };
  return (
    <div className="flex flex-col gap-3" data-testid="tm-controls">
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="secondary" aria-label="Go to start" onClick={act(() => pb.seek(0))}>
          |&lt;
        </Button>
        <Button
          variant="secondary"
          aria-label="Step back"
          data-testid="tm-back"
          onClick={act(() => pb.stepBack())}
        >
          &lt;
        </Button>
        <Button
          aria-label={pb.playing ? "Pause" : "Play"}
          data-testid="tm-play"
          onClick={act(() => (pb.playing ? pb.pause() : pb.play()))}
        >
          {pb.playing ? "Pause" : "Play"}
        </Button>
        <Button
          variant="secondary"
          aria-label="Step forward"
          data-testid="tm-forward"
          onClick={act(() => pb.step())}
        >
          &gt;
        </Button>
        <Button variant="secondary" aria-label="Go to end" onClick={act(() => pb.seek(pb.length))}>
          &gt;|
        </Button>
        <Select
          label="Speed (events/s)"
          value={pb.speed}
          onChange={(e) => {
            pb.setSpeed(Number(e.target.value) as PlaybackSpeed);
            props.onChange();
          }}
        >
          {PLAYBACK_SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <Select
          label="Order by"
          value={props.axis}
          onChange={(e) => props.onAxis(e.target.value as Axis)}
          data-testid="tm-axis"
        >
          {AXES.map((a) => (
            <option key={a} value={a}>
              {
                {
                  causal: "Causal (trusted)",
                  occurred: "Occurrence (claim)",
                  observed: "Observation (device clock)",
                  received: "Receipt (this node)",
                }[a]
              }
            </option>
          ))}
        </Select>
        {props.axis === "occurred" && props.sources.length > 1 && (
          <Select
            label="Clock"
            value={props.source}
            onChange={(e) => props.onSource(e.target.value as OccurredSource | "")}
          >
            <option value="">all (mixed clocks)</option>
            {props.sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </div>
      <input
        type="range"
        min={0}
        max={pb.length}
        value={pb.position}
        aria-label="Timeline position"
        data-testid="tm-scrubber"
        className="w-full accent-[var(--accent)]"
        onChange={(e) => {
          pb.seek(Number(e.target.value));
          props.onChange();
        }}
      />
      <p className="text-xs text-muted" data-testid="tm-position">
        {pb.position} of {pb.length} events. Axis: {props.axis}.
        {props.axis === "received" && " Events with unknown receipt time are not on this axis."}
      </p>
    </div>
  );
}

/** One column per bucket of events, colored by the worst thing in it. Click to seek. */
export function Density({
  ledger,
  pb,
  onSeek,
}: {
  ledger: PreparedLedger;
  pb: Playback;
  onSeek: (k: number) => void;
}) {
  const cols = useMemo(() => {
    const n = pb.order.length;
    const size = Math.max(1, Math.ceil(n / 300));
    const out: { k: number; tone: string }[] = [];
    for (let i = 0; i < n; i += size) {
      const slice = pb.order.slice(i, i + size);
      const tone = slice.some((e) => e.status === "SUSPECT")
        ? "var(--bad)"
        : slice.some((e) => hasAnomaly(flagsOf(ledger, e)))
          ? "var(--warn)"
          : "var(--accent)";
      out.push({ k: Math.min(n, i + size), tone });
    }
    return out;
  }, [ledger, pb.order]);
  const total = Math.max(1, cols.length);
  const cur = cols.findIndex((c) => c.k >= pb.position);
  return (
    <svg
      viewBox={`0 0 ${String(total)} 12`}
      preserveAspectRatio="none"
      className="h-8 w-full rounded border border-border bg-background"
      role="img"
      aria-label="Event density. Purple: normal. Amber: time anomaly. Red: later classified suspect."
    >
      {cols.map((c, i) => (
        <rect
          key={c.k}
          x={i}
          y={2}
          width={0.9}
          height={8}
          fill={c.tone}
          opacity={i <= cur ? 1 : 0.35}
          onClick={() => onSeek(c.k)}
          style={{ cursor: "pointer" }}
        />
      ))}
      {cur >= 0 && <rect x={cur} y={0} width={0.9} height={12} fill="var(--foreground)" />}
    </svg>
  );
}

export function EventList({
  ledger,
  events,
  position,
  order,
  selected,
  onSelect,
}: {
  ledger: PreparedLedger;
  events: readonly PreparedEvent[];
  position: number;
  order: readonly PreparedEvent[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const included = useMemo(
    () => new Set(order.slice(0, position).map((e) => e.id)),
    [order, position],
  );
  // Window around the playhead: the last included event within the filtered list.
  let head = -1;
  events.forEach((e, i) => {
    if (included.has(e.id)) head = i;
  });
  const from = Math.max(0, head - 25);
  const rows = events.slice(from, from + 80);
  return (
    <div className="max-h-96 overflow-auto rounded border border-border" data-testid="tm-events">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-panel text-muted">
          <tr>
            <th className="p-1">#</th>
            <th className="p-1">Event</th>
            <th className="p-1">Actor</th>
            <th className="p-1">Record</th>
            <th className="p-1">Occurred (claim)</th>
            <th className="p-1">Flags</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const h = e.event.header;
            const on = included.has(e.id);
            return (
              <tr
                key={e.id}
                data-testid="tm-event-row"
                aria-selected={selected === e.id}
                className={`cursor-pointer border-t border-border hover:bg-border/40 ${selected === e.id ? "bg-border/60" : ""} ${on ? "" : "opacity-40"}`}
                onClick={() => onSelect(e.id)}
              >
                <td className="p-1 text-muted">{e.linIndex}</td>
                <td className="p-1">
                  <button
                    type="button"
                    className="text-left hover:underline"
                    onClick={() => onSelect(e.id)}
                  >
                    {h.type}
                  </button>
                  {e.status === "SUSPECT" && (
                    <span className="ml-1 rounded border border-bad px-1 text-[10px] text-bad">
                      SUSPECT
                    </span>
                  )}
                  {e.projected === null && (
                    <span className="ml-1 text-[10px] text-muted">not projected</span>
                  )}
                </td>
                <td className="p-1">{h.actor}</td>
                <td className="p-1 text-muted">
                  {h.agg.type}:{h.agg.id}
                </td>
                <td className="p-1 text-muted" title={e.occurredSource}>
                  {iso(e.occurredAt)}
                </td>
                <td className="p-1">
                  <FlagBadges flags={flagsOf(ledger, e)} />
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td className="p-3 text-muted" colSpan={6}>
                No events match the filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="p-1 text-[10px] text-muted">
        Showing {rows.length} of {events.length} matching events around the playhead. Dimmed rows
        are after the playhead. Short ids: {rows[0] ? short(rows[0].id) : "-"}...
      </p>
    </div>
  );
}
