"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  CRITICALITIES,
  KINDS,
  KIND_NAMES,
  SCENARIOS,
  SCENARIO_INFO,
  type Kind,
  type ScenarioName,
  type TwinEntity,
} from "@ghostrelay/twinforge";
import { Badge, Button, ErrorText, Field, Select } from "@/components/ui";
import type { TwinRuntime, TwinView } from "@/lib/twin/runtime";
import { STATE_TONE } from "./inspector";

const time = (t: number) => new Date(t).toISOString().slice(11, 19);

function useRun(): [string | null, (fn: () => Promise<unknown>) => void] {
  const [error, setError] = useState<string | null>(null);
  return [
    error,
    (fn) => {
      setError(null);
      fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    },
  ];
}

/** Open alerts and automation proposals. Proposals run only after a human operator approves them. */
export function AlertsPanel({
  rt,
  view,
  onSelect,
  canDecide,
  ws,
}: {
  rt: TwinRuntime;
  view: TwinView;
  onSelect: (id: string) => void;
  canDecide: boolean;
  ws: string;
}) {
  const [error, run] = useRun();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const rank = { crit: 0, warn: 1, stale: 2 } as const;
  const open = [...view.openAlerts].sort(
    (a, b) => rank[a.severity] - rank[b.severity] || b.raisedAt - a.raisedAt,
  );
  const triggers = [...view.triggers].sort(
    (a, b) => Number(b["proposedAt"]) - Number(a["proposedAt"]),
  );
  const tag = (id: string) => view.model.entities.get(id)?.tag ?? id;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <section className="flex flex-col gap-2" data-testid="trigger-list">
        <h3 className="font-medium">Workflow proposals (human approval required)</h3>
        {triggers.length === 0 && (
          <p className="text-xs text-muted">
            No proposals. Critical alerts on high-criticality equipment propose a maintenance work
            order after 20 s.
          </p>
        )}
        {triggers.map((t) => {
          const status = String(t["status"]);
          const effect = t["effect"] as { id: string } | null;
          return (
            <div
              key={t.id}
              className="flex flex-col gap-1 rounded border border-border p-2"
              data-testid={`trigger-${t.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    status === "proposed" ? "pending" : status === "rejected" ? "revoked" : "active"
                  }
                >
                  {status}
                </Badge>
                <button
                  type="button"
                  className="font-medium hover:text-accent-fg"
                  onClick={() => onSelect(String(t["entityId"]))}
                >
                  {String(t["title"])}
                </button>
                <span className="text-xs text-muted">priority {String(t["priority"])}</span>
                {t["simulated"] === true && (
                  <span className="rounded border border-warn px-1 text-[10px] text-warn">
                    SIMULATED source
                  </span>
                )}
                {t["conflict"] === true && <Badge tone="pending">concurrent decisions</Badge>}
              </div>
              <p className="text-xs text-muted">{String(t["rationale"])}</p>
              <p className="text-xs text-muted">
                Proposed {time(Number(t["proposedAt"]))} by {String(t["proposedBy"])} (automation on
                that device)
                {t["decidedBy"] ? ` · ${String(t["decision"])} by ${String(t["decidedBy"])}` : ""}
              </p>
              {effect && (
                <p className="text-xs">
                  Work order{" "}
                  <Link
                    className="text-accent-fg underline"
                    href={`/field/${ws}`}
                    data-testid="trigger-effect"
                  >
                    {effect.id}
                  </Link>{" "}
                  created in FieldOps.
                </p>
              )}
              {status === "proposed" && !view.historical && (
                <div className="flex flex-wrap items-end gap-2">
                  <Field
                    label="Note"
                    value={notes[t.id] ?? ""}
                    onChange={(e) => setNotes({ ...notes, [t.id]: e.target.value })}
                    maxLength={500}
                  />
                  <Button
                    disabled={!canDecide}
                    onClick={() => run(() => rt.decideTrigger(t.id, "approve", notes[t.id] ?? ""))}
                    data-testid="trigger-approve"
                  >
                    Approve and create work order
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canDecide}
                    onClick={() => run(() => rt.decideTrigger(t.id, "reject", notes[t.id] ?? ""))}
                  >
                    Reject
                  </Button>
                  {!canDecide && (
                    <span className="text-xs text-muted">
                      Only owners, admins and operators decide.
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>
      <section className="flex flex-col gap-1" data-testid="alert-list">
        <h3 className="font-medium">Open alerts ({open.length})</h3>
        {open.length === 0 && <p className="text-xs text-muted">No open alerts.</p>}
        <ul className="flex max-h-72 flex-col gap-1 overflow-auto">
          {open.map((a) => (
            <li key={a.key} className="flex items-start gap-2 text-xs">
              <Badge
                tone={
                  a.severity === "crit" ? "revoked" : a.severity === "warn" ? "pending" : "expired"
                }
              >
                {a.severity}
              </Badge>
              <button
                type="button"
                className="text-left hover:text-accent-fg"
                onClick={() => onSelect(a.entityId)}
              >
                <strong>{tag(a.entityId)}</strong> {a.detail}{" "}
                <span className="text-muted">since {time(a.raisedAt)}</span>
                {a.simulated ? <span className="ml-1 text-warn">SIMULATED</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <ErrorText message={error} />
    </div>
  );
}

export function ScenarioPanel({
  rt,
  view,
  disabled,
}: {
  rt: TwinRuntime;
  view: TwinView;
  disabled: boolean;
}) {
  const [error, run] = useRun();
  const [scenario, setScenario] = useState<ScenarioName>("degradation");
  const info = SCENARIO_INFO[scenario];
  const targets = useMemo(
    () =>
      [...view.model.entities.values()]
        .filter((e) => !info.targets.length || info.targets.includes(e.kind))
        .sort((a, b) => (a.tag < b.tag ? -1 : 1)),
    [view.model, info],
  );
  const [target, setTarget] = useState("");
  const [duration, setDuration] = useState(String(info.defaultTicks));
  const tick = rt.tick;
  const chosen = targets.some((t) => t.id === target) ? target : (targets[0]?.id ?? "");
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-xs text-muted">
        Fault injection on the simulator. Schedules are signed ledger events, so every node
        regenerates the same readings. Nothing here touches real equipment.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Select
          label="Scenario"
          value={scenario}
          onChange={(e) => {
            const s = e.target.value as ScenarioName;
            setScenario(s);
            setDuration(String(SCENARIO_INFO[s].defaultTicks));
          }}
          data-testid="scenario-type"
        >
          {SCENARIOS.map((s) => (
            <option key={s} value={s}>
              {SCENARIO_INFO[s].label}
            </option>
          ))}
        </Select>
        <Select
          label="Target"
          value={chosen}
          onChange={(e) => setTarget(e.target.value)}
          data-testid="scenario-target"
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.tag} {t.name}
            </option>
          ))}
        </Select>
        <Field
          label="Duration (ticks)"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          inputMode="numeric"
        />
        <Button
          disabled={disabled || !chosen}
          onClick={() =>
            run(() =>
              rt.run({
                op: "scenario.schedule",
                scenario,
                targetId: chosen,
                startTick: tick + 2,
                durationTicks: Math.max(1, Number(duration) || info.defaultTicks),
                note: "scheduled in TwinForge",
              }),
            )
          }
          data-testid="scenario-run"
        >
          Run scenario
        </Button>
      </div>
      <p className="text-xs text-muted">{info.description}</p>
      <ErrorText message={error} />
      <ul className="flex flex-col gap-1 text-xs" data-testid="scenario-list">
        {[...view.scenarios].reverse().map((s) => {
          const end = Math.min(
            s.startTick + s.durationTicks,
            s.cancelledAtTick ?? Number.MAX_SAFE_INTEGER,
          );
          const state =
            tick < s.startTick
              ? "scheduled"
              : tick < end
                ? "active"
                : s.cancelledAtTick !== null
                  ? "cancelled"
                  : "finished";
          return (
            <li key={s.id} className="flex items-center justify-between gap-2">
              <span>
                <Badge tone={state === "active" ? "pending" : "expired"}>{state}</Badge>{" "}
                {SCENARIO_INFO[s.scenario].label} on{" "}
                {view.model.entities.get(s.targetId)?.tag ?? s.targetId}, ticks {s.startTick}–{end}
              </span>
              {state !== "finished" && state !== "cancelled" && !disabled && (
                <button
                  type="button"
                  className="text-bad hover:underline"
                  onClick={() =>
                    run(() =>
                      rt.run({
                        op: "scenario.cancel",
                        scenarioId: s.id,
                        atTick: Math.max(tick, s.startTick),
                      }),
                    )
                  }
                >
                  cancel
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SourcePanel({ rt }: { rt: TwinRuntime }) {
  const [error, run] = useRun();
  const [url, setUrl] = useState("ws://127.0.0.1:8883/mqtt");
  const mismatch = rt.mqttConfigMismatch();
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-xs text-muted">
        Default: the simulator runs in this browser (works offline). MQTT: subscribe to the Node
        publisher through a broker (<code>pnpm --filter @ghostrelay/twinforge broker</code> and{" "}
        <code>sim</code>). Both sources are SIMULATED; MQTT is the transport, not a device
        connection.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Broker WebSocket URL" value={url} onChange={(e) => setUrl(e.target.value)} />
        {rt.mode === "mqtt" ? (
          <Button variant="secondary" onClick={() => run(() => rt.disconnectMqtt())}>
            Use local simulator
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={!/^wss?:\/\//.test(url)}
            onClick={() => run(() => rt.connectMqtt(url))}
          >
            Subscribe over MQTT
          </Button>
        )}
      </div>
      {rt.mqtt && (
        <p className="text-xs" data-testid="mqtt-status">
          MQTT {rt.mqtt.status.state} · {rt.mqtt.status.messages} messages ·{" "}
          {rt.mqtt.status.invalid} rejected
          {rt.mqtt.status.lastError ? ` · ${rt.mqtt.status.lastError}` : ""}
        </p>
      )}
      {mismatch && (
        <p className="text-xs text-warn">
          Publisher configuration differs from this twin: {mismatch}. History regenerated here will
          not match the received readings.
        </p>
      )}
      <ErrorText message={error ?? rt.lastError} />
    </div>
  );
}

export function Timeline({
  from,
  to,
  value,
  onChange,
  markers,
}: {
  from: number;
  to: number;
  value: number | null;
  onChange: (t: number | null) => void;
  markers: number[];
}) {
  const span = Math.max(1, to - from);
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs" data-testid="timeline">
      <label className="flex flex-1 flex-col gap-1">
        <span className="sr-only">Twin time</span>
        <div className="relative">
          <input
            type="range"
            min={from}
            max={to}
            step={1000}
            value={value ?? to}
            onChange={(e) => {
              const t = Number(e.target.value);
              onChange(t >= to ? null : t);
            }}
            className="w-full accent-[#a78bfa]"
            aria-label="Historical time (twin clock)"
            aria-valuetext={new Date(value ?? to).toISOString()}
            data-testid="timeline-slider"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1">
            {markers.map((m) => (
              <span
                key={m}
                className="absolute top-[-6px] h-2 w-px bg-bad"
                style={{ left: `${String(((m - from) / span) * 100)}%` }}
              />
            ))}
          </div>
        </div>
      </label>
      <span className="font-mono">{new Date(value ?? to).toISOString().slice(11, 19)}</span>
      <Button
        variant={value === null ? "primary" : "secondary"}
        onClick={() => onChange(null)}
        data-testid="timeline-live"
      >
        Live
      </Button>
    </div>
  );
}

export function EntityTable({
  view,
  selected,
  onSelect,
  filter,
}: {
  view: TwinView;
  selected: string | null;
  onSelect: (id: string) => void;
  filter: string;
}) {
  const rows = [...view.model.entities.values()]
    .filter((e) => {
      const f = filter.trim().toLowerCase();
      return (
        !f ||
        e.tag.toLowerCase().includes(f) ||
        e.name.toLowerCase().includes(f) ||
        e.kind.includes(f)
      );
    })
    .sort((a, b) => (a.tag < b.tag ? -1 : 1));
  return (
    <table className="w-full text-xs" data-testid="entity-table">
      <caption className="sr-only">Twin entities with derived state</caption>
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1">Tag</th>
          <th>Name</th>
          <th>State</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => {
          const st = view.states.get(e.id);
          return (
            <tr
              key={e.id}
              className={`cursor-pointer border-t border-border ${selected === e.id ? "bg-border/50" : "hover:bg-border/30"}`}
              onClick={() => onSelect(e.id)}
            >
              <td className="py-1">
                <button
                  type="button"
                  className="font-mono hover:text-accent-fg focus-visible:outline-2 focus-visible:outline-accent"
                  onClick={() => onSelect(e.id)}
                  aria-label={`Select ${e.tag} ${e.name}`}
                >
                  {e.tag}
                </button>
              </td>
              <td>{e.name}</td>
              <td>
                <Badge tone={STATE_TONE[st?.state ?? "unknown"]}>{st?.state ?? "unknown"}</Badge>
                {st?.impactedBy ? <span className="ml-1 text-warn">impacted</span> : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function AddEntity({
  rt,
  view,
  at,
}: {
  rt: TwinRuntime;
  view: TwinView;
  at: { x: number; z: number };
}) {
  const [error, run] = useRun();
  const [kind, setKind] = useState<Kind>("env_sensor");
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [zone, setZone] = useState("");
  const zones = [...view.model.entities.values()].filter((e: TwinEntity) => e.kind === "zone");
  const def = KINDS[kind];
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="add-entity">
      <div className="flex flex-wrap items-end gap-2">
        <Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {KIND_NAMES.filter((k) => k !== "zone").map((k) => (
            <option key={k} value={k}>
              {KINDS[k].label}
            </option>
          ))}
        </Select>
        <Field
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
        />
        <Field
          label="Tag"
          value={tag}
          onChange={(e) => setTag(e.target.value.toUpperCase())}
          maxLength={24}
          placeholder="ENV-12"
        />
        <Select label="Zone" value={zone} onChange={(e) => setZone(e.target.value)}>
          <option value="">none</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </Select>
        <Button
          variant="secondary"
          disabled={!name.trim() || !tag}
          onClick={() =>
            run(async () => {
              const id = tag.toLowerCase();
              await rt.run({
                op: "entity.define",
                entityId: id,
                kind,
                name: name.trim(),
                tag,
                zoneId: zone || null,
                position: {
                  x: Math.round(at.x / 100) * 100,
                  y: def.category === "sensing" ? 2500 : 0,
                  z: Math.round(at.z / 100) * 100,
                },
                rotationDeg: 0,
                model: def.model,
                criticality: CRITICALITIES[0],
                props: {},
                streams: def.metrics.map((metric) => ({
                  streamId: `${id}.${metric}`,
                  metric,
                  via: null,
                })),
                physicalAssetId: null,
              });
              setName("");
              setTag("");
            })
          }
        >
          Add at view center
        </Button>
      </div>
      <p className="text-xs text-muted">
        New entities get one SIMULATED stream per metric of their kind. Move them with the gizmo
        (3D) or by dragging (2D).
      </p>
      <ErrorText message={error} />
    </div>
  );
}
