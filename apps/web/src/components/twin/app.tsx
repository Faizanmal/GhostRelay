"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { dependencyGraph, impact, upstream } from "@ghostrelay/twinforge";
import { Badge, Button, Card, Notice, Select } from "@/components/ui";
import {
  CAMERA_PRESETS,
  HEAT_METRICS,
  heatRGBA,
  idwGrid,
  type HeatMetric,
  type Manifest,
} from "@/lib/twin/layout";
import { SPEEDS, type TwinRuntime, type TwinView } from "@/lib/twin/runtime";
import { Inspector } from "./inspector";
import {
  AddEntity,
  AlertsPanel,
  EntityTable,
  ScenarioPanel,
  SourcePanel,
  Timeline,
} from "./panels";
import { Plan2D } from "./plan2d";
import { webglAvailable, type Layers } from "./scene3d";
import { kindDef } from "@ghostrelay/twinforge";

const Scene3D = dynamic(() => import("./scene3d"), {
  ssr: false,
  loading: () => <p className="p-4 text-sm text-muted">Loading 3D view…</p>,
});

declare global {
  interface Window {
    __twinRuntimePerf?: () => {
      loops: number;
      ticks: number;
      lastLoopMs: number;
      maxLoopMs: number;
      tick: number;
      mode: string;
    };
  }
}

type Tab = "inspect" | "alerts" | "scenarios" | "source" | "entities";
const HEAT_W = 80;
const HEAT_H = 50;

function useVersion(rt: TwinRuntime): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      const now = performance.now();
      if (now - last >= 250) {
        last = now;
        setV((x) => x + 1);
      } else
        pending ??= setTimeout(() => {
          pending = null;
          last = performance.now();
          setV((x) => x + 1);
        }, 250);
    };
    const un = rt.subscribe(bump);
    return () => {
      un();
      if (pending) clearTimeout(pending);
    };
  }, [rt]);
  return v;
}

export function TwinApp({ rt, ws }: { rt: TwinRuntime; ws: string }) {
  const version = useVersion(rt);
  const [historicalAt, setHistoricalAt] = useState<number | null>(null);
  const [histView, setHistView] = useState<TwinView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [layers, setLayers] = useState<Layers>({
    status: true,
    heatmap: false,
    dependencies: true,
    labels: true,
    zones: true,
  });
  const [heatMetric, setHeatMetric] = useState<HeatMetric>("temperature");
  // Client-only component (the page is a client component rendered after the runtime opens).
  const [glOk, setGlOk] = useState<boolean>(
    () => webglAvailable() && !new URLSearchParams(window.location.search).has("nowebgl"),
  );
  const [mode, setModeState] = useState<"3d" | "2d">(() => (glOk ? "3d" : "2d"));
  // Mount the 3D scene lazily on first use, then keep it (see the viewport below).
  const [shown3d, setShown3d] = useState(mode === "3d");
  const setMode = (m: "3d" | "2d") => {
    setModeState(m);
    if (m === "3d") setShown3d(true);
  };
  const [edit, setEdit] = useState(false);
  const [transform, setTransform] = useState<"translate" | "rotate">("translate");
  const [preset, setPreset] = useState("overview");
  const [tab, setTab] = useState<Tab>("inspect");
  const [filter, setFilter] = useState("");
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState<[number, number] | null>(null);
  const [continuous] = useState(() => new URLSearchParams(window.location.search).has("perf"));
  const seq = useRef(0);

  useEffect(() => {
    // Performance probe hook (`?perf`): read-only counters of the simulation loop, used by e2e/twin-perf.
    if (!continuous) return undefined;
    window.__twinRuntimePerf = () => ({ ...rt.perf, tick: rt.tick, mode: rt.mode });
    return () => {
      delete window.__twinRuntimePerf;
    };
  }, [continuous, rt]);

  useEffect(() => {
    fetch("/twin/models/manifest.json")
      .then((r) => r.json() as Promise<Manifest>)
      .then(setManifest, (e: unknown) => setError(`asset manifest: ${String(e)}`));
  }, []);

  useEffect(() => {
    // A stale historical view is ignored below when historicalAt is null or differs from its timestamp.
    if (historicalAt === null) return;
    const mine = ++seq.current;
    void rt.historicalView(historicalAt).then((v) => {
      if (seq.current === mine) setHistView(v);
    });
  }, [rt, historicalAt]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when the runtime emits (version)
  const live = useMemo(() => rt.liveView(), [rt, version]);
  const view = historicalAt !== null && histView?.historical?.at === historicalAt ? histView : live;
  const configured = rt.config() !== null;

  const heat = useMemo(() => {
    if (!layers.heatmap) return null;
    const points = [...view.model.entities.values()]
      .filter((e) => e.kind === "env_sensor")
      .flatMap((e) => {
        const r = view.latest.get(`${e.id}.${heatMetric}`);
        const stale = view.states.get(e.id)?.staleStreams.includes(`${e.id}.${heatMetric}`);
        return r && !stale ? [{ x: e.position.x, z: e.position.z, v: r.v }] : [];
      });
    const grid = idwGrid(points, HEAT_W, HEAT_H);
    return grid
      ? { rgba: heatRGBA(grid, heatMetric), w: HEAT_W, h: HEAT_H, sensors: points.length }
      : null;
  }, [view, layers.heatmap, heatMetric]);

  const dependencies = useMemo(() => {
    if (!selected) return { upstream: [], downstream: [] };
    const g = dependencyGraph(view.model);
    return {
      upstream: upstream(g, selected),
      downstream: [...impact(g, [selected]).impacted.keys()],
    };
  }, [view.model, selected]);

  const entities = useMemo(
    () => [...view.model.entities.values()].sort((a, b) => (a.tag < b.tag ? -1 : 1)),
    [view.model],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === "Escape") setSelected(null);
      if (e.key === "]" || e.key === "[") {
        const i = entities.findIndex((x) => x.id === selected);
        const next = entities[(i + (e.key === "]" ? 1 : -1) + entities.length) % entities.length];
        if (next) {
          setSelected(next.id);
          setTab("inspect");
        }
      }
      const p = CAMERA_PRESETS[Number(e.key) - 1];
      if (p && mode === "3d") setPreset(p.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [entities, selected, mode]);

  const select = (id: string | null) => {
    setSelected(id);
    if (id) setTab("inspect");
  };
  const place = (
    id: string,
    position: { x: number; y: number; z: number },
    rotationDeg: number,
  ) => {
    rt.run({ op: "entity.place", entityId: id, position, rotationDeg }).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  };
  const roles = rt.kernel.memberRoles(rt.field.signer.deviceId, rt.field.meta.actor);
  const canDecide = ["owner", "admin", "operator"].some((r) => roles.has(r as never));
  const canEdit = canDecide && historicalAt === null;
  const tl = configured ? rt.timeline() : null;
  const markers = useMemo(
    () =>
      view.alerts.length
        ? view.alerts
            .filter((a) => a["severity"] === "crit")
            .map((a) => Number(a["raisedAt"]))
            .slice(-60)
        : [],
    [view.alerts],
  );
  const sel = selected ? view.model.entities.get(selected) : undefined;
  const cfg = rt.config();

  if (!configured) {
    return (
      <Card title="No twin in this workspace yet">
        <div className="flex flex-col gap-3 text-sm">
          <p>
            Load the demo: an original 80 m × 50 m distribution warehouse with storage racks, a
            conveyor line and sorter, drives, a palletizer, a maintenance bay, an electrical room
            (feed, switchgear, transformer, MCCs, UPS, boards), environmental and condition sensors,
            gateways and access points.
          </p>
          <Notice>
            All telemetry for the demo is SIMULATED by a deterministic simulator. Nothing is
            connected to real machinery.
          </Notice>
          {seeding ? (
            <p data-testid="seed-progress">
              Writing signed ledger events… {seeding[0]} / {seeding[1]}
            </p>
          ) : (
            <Button
              disabled={!canDecide}
              onClick={() => {
                setSeeding([0, 1]);
                rt.seedDemo((d, t) => setSeeding([d, t])).then(
                  () => setSeeding(null),
                  (e: unknown) => {
                    setSeeding(null);
                    setError(e instanceof Error ? e.message : String(e));
                  },
                );
              }}
              data-testid="seed-demo"
            >
              Load demo warehouse
            </Button>
          )}
          {error && <p className="text-bad">{error}</p>}
        </div>
      </Card>
    );
  }

  const tabs: [Tab, string][] = [
    ["inspect", "Inspect"],
    ["alerts", `Alerts & approvals (${String(view.openAlerts.length)})`],
    ["scenarios", "Scenarios"],
    ["entities", "Entities"],
    ["source", "Telemetry source"],
  ];

  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex flex-wrap items-center gap-2 rounded-md border border-warn/60 bg-warn/5 px-3 py-2 text-xs text-warn"
        role="status"
        data-testid="simulated-banner"
      >
        <strong>SIMULATED</strong>
        <span>
          All readings come from a deterministic simulator (seed {cfg?.seed},{" "}
          {rt.mode === "mqtt" ? "received over MQTT" : "running in this browser"}). No physical
          equipment is connected to this twin.
        </span>
      </div>
      {view.historical && (
        <div
          className="rounded-md border border-accent/60 bg-accent/10 px-3 py-2 text-xs"
          role="status"
          data-testid="historical-banner"
        >
          Historical view at{" "}
          {new Date(view.historical.at).toISOString().replace("T", " ").slice(0, 19)} (twin clock),
          reconstructed from {view.historical.events} ledger events and stored or regenerated
          readings. Read-only: no effects run.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button
          variant={rt.running ? "secondary" : "primary"}
          onClick={() => rt.setRunning(!rt.running)}
          disabled={rt.mode === "mqtt"}
          data-testid="sim-toggle"
        >
          {rt.running ? "Pause" : "Run"}
        </Button>
        <label className="flex items-center gap-1 text-xs">
          Speed
          <select
            className="rounded border border-border bg-background px-1 py-1"
            value={rt.speed}
            onChange={(e) => rt.setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])}
            aria-label="Simulation speed"
            data-testid="sim-speed"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <span className="font-mono text-xs" data-testid="twin-clock">
          tick {rt.tick} · {new Date(rt.now()).toISOString().slice(11, 19)}
        </span>
        <Badge
          tone={
            rt.mode === "mqtt"
              ? rt.mqtt?.status.state === "connected"
                ? "active"
                : "pending"
              : "trusted"
          }
        >
          {rt.mode === "mqtt" ? `MQTT ${rt.mqtt?.status.state ?? ""}` : "local simulator"}
        </Badge>
        <span className="mx-1 h-5 w-px bg-border" />
        <div role="group" aria-label="View" className="flex gap-1">
          <Button
            variant={mode === "3d" ? "primary" : "secondary"}
            disabled={!glOk}
            onClick={() => setMode("3d")}
            data-testid="view-3d"
          >
            3D
          </Button>
          <Button
            variant={mode === "2d" ? "primary" : "secondary"}
            onClick={() => setMode("2d")}
            data-testid="view-2d"
          >
            2D plan
          </Button>
        </div>
        {mode === "3d" && (
          <Select
            label=""
            aria-label="Camera"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
          >
            {CAMERA_PRESETS.map((p, i) => (
              <option key={p.id} value={p.id}>
                {i + 1}. {p.label}
              </option>
            ))}
          </Select>
        )}
        <span className="mx-1 h-5 w-px bg-border" />
        {(Object.keys(layers) as (keyof Layers)[]).map((k) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={layers[k]}
              onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })}
              data-testid={`layer-${k}`}
            />
            {k}
          </label>
        ))}
        {layers.heatmap && (
          <select
            className="rounded border border-border bg-background px-1 py-1 text-xs"
            value={heatMetric}
            onChange={(e) => setHeatMetric(e.target.value as HeatMetric)}
            aria-label="Heatmap metric"
          >
            {(Object.keys(HEAT_METRICS) as HeatMetric[]).map((m) => (
              <option key={m} value={m}>
                {HEAT_METRICS[m].label}
              </option>
            ))}
          </select>
        )}
        <span className="mx-1 h-5 w-px bg-border" />
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={edit}
            disabled={!canEdit}
            onChange={(e) => setEdit(e.target.checked)}
            data-testid="edit-toggle"
          />
          Edit layout
        </label>
        {edit && mode === "3d" && (
          <select
            className="rounded border border-border bg-background px-1 py-1 text-xs"
            value={transform}
            onChange={(e) => setTransform(e.target.value as "translate" | "rotate")}
            aria-label="Gizmo mode"
          >
            <option value="translate">Move</option>
            <option value="rotate">Rotate</option>
          </select>
        )}
      </div>
      {glOk === false && (
        <Notice>
          WebGL is not available in this browser, so the twin uses the 2D floor plan. All features
          except the 3D camera work the same.
        </Notice>
      )}
      {error && (
        <p className="text-sm text-bad" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-2">
          <div
            className="relative h-[62vh] min-h-[420px] overflow-hidden rounded-lg border border-border"
            data-testid="twin-viewport"
            data-mode={mode}
          >
            {/* The 3D scene stays mounted (hidden, props frozen) once shown: unmounting the R3F tree with drei
                Html portals raised a React DOM removeChild error on every 3D→2D switch (e2e, 2026-11-18), and
                remounting re-decodes the GLB. */}
            {manifest && glOk && shown3d && (
              <div
                className={mode === "3d" ? "h-full w-full" : "hidden"}
                aria-hidden={mode !== "3d"}
              >
                <Scene3D
                  active={mode === "3d"}
                  view={view}
                  manifest={manifest}
                  selected={selected}
                  layers={layers}
                  heat={heat}
                  dependencies={dependencies}
                  preset={preset}
                  onSelect={select}
                  edit={{
                    enabled: mode === "3d" && edit && canEdit,
                    mode: transform,
                    onPlace: place,
                  }}
                  continuous={continuous && mode === "3d"}
                  onContextLost={() => {
                    setGlOk(false);
                    setMode("2d");
                  }}
                />
              </div>
            )}
            {manifest && mode === "3d" && glOk ? null : manifest ? (
              <Plan2D
                view={view}
                manifest={manifest}
                selected={selected}
                onSelect={select}
                layers={layers}
                heat={heat}
                dependencies={dependencies}
                categoryOf={(k) => kindDef(k)?.category ?? "equipment"}
                edit={{ enabled: edit && canEdit, onPlace: place }}
              />
            ) : (
              <p className="p-4 text-sm text-muted">Loading assets…</p>
            )}
            <Legend heat={heat ? { metric: heatMetric, sensors: heat.sensors } : null} />
          </div>
          {tl && (
            <Timeline
              from={tl.from}
              to={Math.max(tl.to, rt.now())}
              value={historicalAt}
              onChange={setHistoricalAt}
              markers={markers}
            />
          )}
          {edit && canEdit && <AddEntity rt={rt} view={view} at={{ x: 0, z: 0 }} />}
        </div>
        <aside className="flex min-h-0 flex-col gap-2">
          <nav aria-label="Twin panels" className="overflow-x-auto">
            <ul className="flex min-w-max gap-1 border-b border-border">
              {tabs.map(([k, label]) => (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => setTab(k)}
                    aria-current={tab === k ? "page" : undefined}
                    className={`px-2 py-1.5 text-xs ${tab === k ? "border-b-2 border-accent" : "text-muted hover:text-foreground"}`}
                    data-testid={`tab-${k}`}
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="max-h-[70vh] overflow-auto pr-1">
            {tab === "inspect" &&
              (sel ? (
                <Inspector
                  rt={rt}
                  view={view}
                  entity={sel}
                  onSelect={select}
                  editMode={edit && canEdit}
                  ws={ws}
                />
              ) : (
                <p className="text-sm text-muted">
                  Select equipment in the view or the Entities tab. Keys: [ and ] cycle, Esc clears,
                  1–5 camera presets.
                </p>
              ))}
            {tab === "alerts" && (
              <AlertsPanel rt={rt} view={view} onSelect={select} canDecide={canDecide} ws={ws} />
            )}
            {tab === "scenarios" && (
              <ScenarioPanel rt={rt} view={view} disabled={!canDecide || historicalAt !== null} />
            )}
            {tab === "entities" && (
              <div className="flex flex-col gap-2">
                <input
                  className="rounded border border-border bg-background px-2 py-1 text-sm"
                  placeholder="Filter by tag, name or kind"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  aria-label="Filter entities"
                />
                <EntityTable view={view} selected={selected} onSelect={select} filter={filter} />
              </div>
            )}
            {tab === "source" && <SourcePanel rt={rt} />}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Legend({ heat }: { heat: { metric: HeatMetric; sensors: number } | null }) {
  const states: [string, string][] = [
    ["nominal", "#22c55e"],
    ["degraded", "#f59e0b"],
    ["failed", "#ef4444"],
    ["unknown / stale", "#94a3b8"],
    ["maintenance", "#3b82f6"],
    ["impacted", "#f97316"],
  ];
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 flex flex-col gap-1 rounded bg-black/70 p-2 text-[11px] text-white">
      <div className="flex flex-wrap gap-2">
        {states.map(([label, color]) => (
          <span key={label} className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
      {heat && (
        <div className="flex items-center gap-2">
          <span>
            {HEAT_METRICS[heat.metric].label} {HEAT_METRICS[heat.metric].min / 1000}–
            {HEAT_METRICS[heat.metric].max / 1000} {HEAT_METRICS[heat.metric].unit}
          </span>
          <span
            className="inline-block h-2 w-24"
            style={{ background: "linear-gradient(90deg,#2563eb,#10b981,#facc15,#ef4444)" }}
          />
          <span>
            IDW from {heat.sensors} sensors · <strong className="text-warn">SIMULATED</strong>
          </span>
        </div>
      )}
    </div>
  );
}
