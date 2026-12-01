"use client";

/** Asset inspection: schema fields, derived state, live readings and charts, alerts, dependencies, history. */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  CRITICALITIES,
  KINDS,
  RELATIONS,
  RELATION_LABELS,
  dependencyGraph,
  formatValue,
  impact,
  kindDef,
  upstream,
  type Reading,
  type Relation,
  type StreamInfo,
  type TwinEntity,
} from "@ghostrelay/twinforge";
import { Badge, Button, ErrorText, Field, Select } from "@/components/ui";
import type { TwinRuntime, TwinView } from "@/lib/twin/runtime";
import { Sparkline, TelemetryChart } from "./chart";

const WINDOWS = [
  [5 * 60_000, "5 min"],
  [15 * 60_000, "15 min"],
  [60 * 60_000, "1 h"],
] as const;

export const STATE_TONE: Record<string, string> = {
  nominal: "active",
  degraded: "pending",
  failed: "revoked",
  unknown: "expired",
  maintenance: "trusted",
  unmonitored: "expired",
};

const time = (t: number) => new Date(t).toISOString().slice(11, 19);

function useSeries(rt: TwinRuntime, stream: StreamInfo | null, from: number, to: number) {
  const [data, setData] = useState<{ readings: Reading[]; regeneratedBefore: number | null }>({
    readings: [],
    regeneratedBefore: null,
  });
  // Re-query at most every 2 s of twin time to keep IndexedDB load low on slow machines.
  const bucket = Math.floor(to / 2000);
  useEffect(() => {
    if (!stream) return undefined;
    let cancelled = false;
    void rt.series(stream.streamId, from, to).then((d) => {
      if (!cancelled) setData(d);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `to` is bucketed on purpose
  }, [rt, stream?.streamId, from, bucket]);
  return data;
}

export function Inspector({
  rt,
  view,
  entity,
  onSelect,
  editMode,
  ws,
}: {
  rt: TwinRuntime;
  view: TwinView;
  entity: TwinEntity;
  onSelect: (id: string) => void;
  editMode: boolean;
  ws: string;
}) {
  const status = view.states.get(entity.id);
  const kind = kindDef(entity.kind);
  const [streamId, setStreamId] = useState<string | null>(entity.streams[0]?.streamId ?? null);
  const [win, setWin] = useState<number>(WINDOWS[0][0]);
  const [error, setError] = useState<string | null>(null);
  // The chosen stream must belong to the shown entity; otherwise fall back to its first stream (derived, no effect).
  const activeId =
    streamId && entity.streams.some((s) => s.streamId === streamId)
      ? streamId
      : (entity.streams[0]?.streamId ?? null);
  const stream = activeId ? (view.model.streams.get(activeId) ?? null) : null;
  const to = view.tRef;
  const series = useSeries(rt, stream, to - win, to);
  const g = useMemo(() => dependencyGraph(view.model), [view.model]);
  const deps = g.dependencies.get(entity.id) ?? [];
  const dependents = g.dependents.get(entity.id) ?? [];
  const blast = useMemo(() => [...impact(g, [entity.id]).impacted.keys()], [g, entity.id]);
  const up = useMemo(() => upstream(g, entity.id), [g, entity.id]);
  const alerts = view.alerts
    .filter((a) => a["entityId"] === entity.id)
    .sort((a, b) => Number(b["raisedAt"]) - Number(a["raisedAt"]));
  const name = (id: string) => view.model.entities.get(id)?.tag ?? id;
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const live = !view.historical;

  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="inspector">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold" data-testid="inspector-title">
            {entity.tag} · {entity.name}
          </h2>
          <Badge tone={STATE_TONE[status?.state ?? "unknown"]}>{status?.state ?? "unknown"}</Badge>
          {status?.impactedBy && <Badge tone="pending">impacted</Badge>}
          {status?.simulated && (
            <span
              className="rounded border border-warn px-1.5 py-0.5 text-xs text-warn"
              data-testid="badge-simulated"
              title="Readings come from the deterministic simulator. No physical equipment is connected."
            >
              SIMULATED
            </span>
          )}
          {(status?.staleStreams.length ?? 0) > 0 && (
            <span className="rounded border border-muted px-1.5 py-0.5 text-xs text-muted">
              STALE
            </span>
          )}
        </div>
        <p className="text-xs text-muted">
          {kind?.label ?? entity.kind} · criticality {entity.criticality} · zone{" "}
          {entity.zoneId ? name(entity.zoneId) : "none"} · ({(entity.position.x / 1000).toFixed(1)},{" "}
          {(entity.position.z / 1000).toFixed(1)}) m, {entity.rotationDeg}°
        </p>
        {entity.physicalAssetId && (
          <p className="text-xs">
            Asset record:{" "}
            <Link className="text-accent hover:underline" href={`/field/${ws}`}>
              {entity.physicalAssetId}
            </Link>{" "}
            <span className="text-muted">
              (FieldOps register; the twin itself is not connected to the machine)
            </span>
          </p>
        )}
        {status?.impactedBy && (
          <p className="text-xs text-warn">
            Down because of {status.impactedBy.slice(0, -1).map(name).join(" → ")}
          </p>
        )}
        {status?.reasons.map((r) => (
          <p key={r} className="text-xs text-muted">
            {r}
          </p>
        ))}
        {entity.conflicts.length > 0 && (
          <p className="text-xs text-warn">
            Concurrent edits on: {entity.conflicts.join(", ")} (see history)
          </p>
        )}
        {entity.warnings.map((w) => (
          <p key={w} className="text-xs text-warn">
            {w}
          </p>
        ))}
      </header>

      {entity.streams.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">Telemetry</h3>
          <ul className="flex flex-col divide-y divide-border rounded border border-border">
            {entity.streams.map((s) => {
              const r = view.latest.get(s.streamId);
              const stale = status?.staleStreams.includes(s.streamId);
              return (
                <li key={s.streamId}>
                  <button
                    type="button"
                    className={`flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-border/40 ${activeId === s.streamId ? "bg-border/40" : ""}`}
                    onClick={() => setStreamId(s.streamId)}
                    aria-pressed={activeId === s.streamId}
                  >
                    <span className="flex flex-col">
                      <span>{s.metric}</span>
                      <span className="text-[11px] text-muted">
                        {s.via ? `via ${name(s.via)}` : "direct"}
                      </span>
                    </span>
                    {activeId === s.streamId && (
                      <Sparkline readings={series.readings.slice(-120)} />
                    )}
                    <span
                      className={`font-mono ${stale ? "text-muted" : ""}`}
                      data-testid={`reading-${s.streamId}`}
                    >
                      {r ? formatValue(s.metric, r.v) : "—"}
                      {stale ? " (stale)" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {stream && (
            <>
              <div className="flex gap-1" role="group" aria-label="Chart window">
                {WINDOWS.map(([ms, label]) => (
                  <button
                    key={ms}
                    type="button"
                    className={`rounded border px-2 py-0.5 text-xs ${win === ms ? "border-accent text-accent" : "border-border text-muted"}`}
                    onClick={() => setWin(ms)}
                    aria-pressed={win === ms}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <TelemetryChart
                readings={series.readings}
                from={to - win}
                to={to}
                metric={stream.metric}
                kind={entity.kind}
                periodMs={rt.simulator()?.config.periodMs ?? 1000}
                regeneratedBefore={series.regeneratedBefore}
                title={`${entity.tag} ${stream.metric}`}
              />
            </>
          )}
        </section>
      )}

      <section className="flex flex-col gap-1">
        <h3 className="font-medium">Dependencies</h3>
        <p className="text-xs">
          Needs:{" "}
          {deps.length ? (
            deps.map((d) => <EntityLink key={d} id={d} label={name(d)} onSelect={onSelect} />)
          ) : (
            <span className="text-muted">nothing</span>
          )}
        </p>
        <p className="text-xs">
          Needed by:{" "}
          {dependents.length ? (
            dependents.map((d) => <EntityLink key={d} id={d} label={name(d)} onSelect={onSelect} />)
          ) : (
            <span className="text-muted">nothing</span>
          )}
        </p>
        <p className="text-xs text-muted" data-testid="impact-summary">
          If it fails: {blast.length} entities go down
          {blast.length
            ? ` (${blast.slice(0, 8).map(name).join(", ")}${blast.length > 8 ? ", …" : ""})`
            : ""}
          . Upstream chain: {up.length} entities.
        </p>
        {view.model.edges
          .filter((e) => e.src === entity.id || e.dst === entity.id)
          .map((e) => (
            <div key={e.id} className="flex items-center justify-between text-xs">
              <span>
                {name(e.src)} {RELATION_LABELS[e.rel]} {name(e.dst)}
              </span>
              {editMode && live && (
                <button
                  type="button"
                  className="text-bad hover:underline"
                  onClick={() =>
                    run(() => rt.run({ op: "relationship.remove", relationshipId: e.id }))
                  }
                >
                  remove
                </button>
              )}
            </div>
          ))}
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="font-medium">
          Alerts ({alerts.filter((a) => a["open"] === true).length} open)
        </h3>
        {alerts.length === 0 && <p className="text-xs text-muted">None recorded.</p>}
        <ul className="flex max-h-40 flex-col gap-1 overflow-auto">
          {alerts.slice(0, 20).map((a) => (
            <li key={a.id} className="flex items-start justify-between gap-2 text-xs">
              <span>
                <Badge
                  tone={
                    a["open"] === true
                      ? a["severity"] === "crit"
                        ? "revoked"
                        : "pending"
                      : "expired"
                  }
                >
                  {String(a["severity"])}
                </Badge>{" "}
                {String(a["detail"])}
                <span className="block text-muted">
                  {time(Number(a["raisedAt"]))}
                  {a["clearedAt"] !== null
                    ? ` → ${time(Number(a["clearedAt"]))}`
                    : " (open)"} · {String(a["detector"])} · by {String(a["raisedBy"])}
                  {Number(a["duplicates"]) > 0
                    ? ` · seen by ${String((a["observers"] as string[]).length)} nodes`
                    : ""}
                  {a["simulated"] === true ? " · SIMULATED" : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {live && (
        <Actions
          key={`${entity.id}:${entity.name}`}
          rt={rt}
          entity={entity}
          view={view}
          editMode={editMode}
          onError={setError}
        />
      )}
      <ErrorText message={error} />

      <section className="flex flex-col gap-1">
        <h3 className="font-medium">History (ledger)</h3>
        <ol
          className="flex max-h-48 flex-col gap-1 overflow-auto text-xs"
          data-testid="entity-history"
        >
          {[...entity.history].reverse().map((h) => (
            <li key={`${h.event}-${h.op}`}>
              <span className="text-muted">{time(h.at)}</span> {h.op}{" "}
              {h.fields?.join(", ") ?? h.state ?? ""} by {h.by}
              {h.overrode?.map((o) => (
                <span key={o.event} className="block text-warn">
                  concurrent edit overrode {o.field} = {JSON.stringify(o.value)} by {o.by}
                </span>
              ))}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function EntityLink({
  id,
  label,
  onSelect,
}: {
  id: string;
  label: string;
  onSelect: (id: string) => void;
}) {
  return (
    <button type="button" className="mr-1 text-accent hover:underline" onClick={() => onSelect(id)}>
      {label}
    </button>
  );
}

function Actions({
  rt,
  entity,
  view,
  editMode,
  onError,
}: {
  rt: TwinRuntime;
  entity: TwinEntity;
  view: TwinView;
  editMode: boolean;
  onError: (e: string | null) => void;
}) {
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [rel, setRel] = useState<Relation>("depends_on");
  const [target, setTarget] = useState("");
  // Remounted per entity and name (key in the parent), so the field starts from the current name.
  const [rename, setRename] = useState(entity.name);
  const run = (fn: () => Promise<unknown>) => {
    onError(null);
    fn().catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };
  const others = [...view.model.entities.values()]
    .filter((e) => e.id !== entity.id)
    .sort((a, b) => (a.tag < b.tag ? -1 : 1));
  return (
    <section className="flex flex-col gap-2 rounded border border-border p-2">
      <h3 className="font-medium">Actions</h3>
      {entity.assertion && entity.assertion.expiresAt > view.tRef ? (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span>
            Asserted {entity.assertion.state} until {time(entity.assertion.expiresAt)}:{" "}
            {entity.assertion.reason}
          </span>
          <Button
            variant="secondary"
            onClick={() =>
              run(() =>
                rt.run({
                  op: "state.clearAssertion",
                  entityId: entity.id,
                  reason: "cleared in TwinForge",
                }),
              )
            }
          >
            Clear
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Field
            label="Maintenance reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
          />
          <Field
            label="Minutes (twin clock)"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            inputMode="numeric"
          />
          <Button
            variant="secondary"
            disabled={reason.trim().length < 3}
            onClick={() =>
              run(() =>
                rt.run({
                  op: "state.assert",
                  entityId: entity.id,
                  state: "maintenance",
                  reason,
                  expiresAt: view.tRef + Math.max(1, Number(minutes) || 30) * 60_000,
                }),
              )
            }
          >
            Put in maintenance
          </Button>
        </div>
      )}
      {editMode && (
        <div
          className="flex flex-col gap-2 border-t border-border pt-2"
          data-testid="entity-editor"
        >
          <div className="flex flex-wrap items-end gap-2">
            <Field
              label="Name"
              value={rename}
              onChange={(e) => setRename(e.target.value)}
              maxLength={120}
            />
            <Button
              variant="secondary"
              disabled={!rename.trim() || rename === entity.name}
              onClick={() =>
                run(() =>
                  rt.run({
                    op: "entity.update",
                    entityId: entity.id,
                    field: "name",
                    value: rename.trim(),
                  }),
                )
              }
            >
              Rename
            </Button>
            <Select
              label="Criticality"
              value={entity.criticality}
              onChange={(e) =>
                run(() =>
                  rt.run({
                    op: "entity.update",
                    entityId: entity.id,
                    field: "criticality",
                    value: e.target.value,
                  }),
                )
              }
            >
              {CRITICALITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
            <Select
              label="Rotation"
              value={String(entity.rotationDeg)}
              onChange={(e) =>
                run(() =>
                  rt.run({
                    op: "entity.place",
                    entityId: entity.id,
                    position: entity.position,
                    rotationDeg: Number(e.target.value),
                  }),
                )
              }
            >
              {[0, 90, 180, 270, ...(entity.rotationDeg % 90 ? [entity.rotationDeg] : [])].map(
                (d) => (
                  <option key={d} value={d}>
                    {d}°
                  </option>
                ),
              )}
            </Select>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Select
              label="Relationship"
              value={rel}
              onChange={(e) => setRel(e.target.value as Relation)}
              data-testid="rel-type"
            >
              {RELATIONS.map((r) => (
                <option key={r} value={r}>
                  {RELATION_LABELS[r]}
                </option>
              ))}
            </Select>
            <Select
              label="Target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              data-testid="rel-target"
            >
              <option value="">Choose…</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.tag} {o.name}
                </option>
              ))}
            </Select>
            <Button
              variant="secondary"
              disabled={!target}
              onClick={() =>
                run(() => rt.run({ op: "relationship.define", src: entity.id, rel, dst: target }))
              }
              data-testid="rel-add"
            >
              Add relationship
            </Button>
          </div>
          <Button
            variant="danger"
            onClick={() =>
              run(() =>
                rt.run({
                  op: "entity.retire",
                  entityId: entity.id,
                  reason: "retired in the twin editor",
                }),
              )
            }
          >
            Retire {KINDS[entity.kind].label.toLowerCase()}
          </Button>
        </div>
      )}
    </section>
  );
}
