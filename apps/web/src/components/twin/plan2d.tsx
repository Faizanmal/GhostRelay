"use client";

/**
 * 2D floor plan (SVG): WebGL fallback and an always-available alternative view. Same data, selection,
 * status overlays, heatmap, dependency lines and editing (drag to move, snapped to 100 mm) as the 3D view.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { STATE_COLORS, type TwinEntity } from "@ghostrelay/twinforge";
import { SITE, footprint, type Manifest } from "@/lib/twin/layout";
import type { Layers, SceneProps } from "./scene3d";

const CATEGORY_FILL: Record<string, string> = {
  storage: "#3b4a6b",
  material_handling: "#374151",
  equipment: "#4b5563",
  maintenance: "#6b5b2e",
  electrical: "#5b3a3a",
  sensing: "#e5e7eb",
  network: "#d1d5db",
  access: "#1f6f4a",
};

export interface PlanProps {
  view: SceneProps["view"];
  manifest: Manifest;
  selected: string | null;
  onSelect: (id: string | null) => void;
  layers: Layers;
  heat: SceneProps["heat"];
  dependencies: SceneProps["dependencies"];
  categoryOf: (kind: string) => string;
  edit: { enabled: boolean; onPlace: SceneProps["edit"]["onPlace"] };
}

function heatImage(heat: NonNullable<PlanProps["heat"]>): string {
  const c = document.createElement("canvas");
  c.width = heat.w;
  c.height = heat.h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const data = ctx.createImageData(heat.w, heat.h);
  data.data.set(heat.rgba);
  ctx.putImageData(data, 0, 0);
  return c.toDataURL();
}

export function Plan2D(p: PlanProps) {
  const models = useMemo(() => new Map(p.manifest.models.map((m) => [m.key, m])), [p.manifest]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{
    id: string;
    dx: number;
    dz: number;
    x: number;
    z: number;
  } | null>(null);
  const [heatUrl, setHeatUrl] = useState<string | null>(null);
  useEffect(() => {
    // Canvas encoding runs after render; the plan shows without the overlay until it is ready.
    const id = requestAnimationFrame(() => setHeatUrl(p.heat ? heatImage(p.heat) : null));
    return () => cancelAnimationFrame(id);
  }, [p.heat]);
  const entities = [...p.view.model.entities.values()];
  const zones = entities.filter((e) => e.kind === "zone");
  const things = entities.filter((e) => e.kind !== "zone");
  const toPlan = (ev: { clientX: number; clientY: number }): { x: number; z: number } => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return { x: 0, z: 0 };
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
    return { x: pt.x, z: pt.y };
  };
  const pos = (e: TwinEntity) =>
    drag?.id === e.id ? { x: drag.x, z: drag.z } : { x: e.position.x, z: e.position.z };
  const sel = p.selected ? p.view.model.entities.get(p.selected) : undefined;

  const onDown = (e: TwinEntity) => (ev: ReactPointerEvent<SVGGElement>) => {
    ev.stopPropagation();
    p.onSelect(e.id);
    if (!p.edit.enabled || e.kind === "zone") return;
    const at = toPlan(ev);
    (ev.currentTarget as SVGGElement).setPointerCapture(ev.pointerId);
    setDrag({
      id: e.id,
      dx: at.x - e.position.x,
      dz: at.z - e.position.z,
      x: e.position.x,
      z: e.position.z,
    });
  };
  const onMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    const at = toPlan(ev);
    setDrag({
      ...drag,
      x: Math.round((at.x - drag.dx) / 100) * 100,
      z: Math.round((at.z - drag.dz) / 100) * 100,
    });
  };
  const onUp = () => {
    if (!drag) return;
    const e = p.view.model.entities.get(drag.id);
    if (e && (drag.x !== e.position.x || drag.z !== e.position.z))
      p.edit.onPlace(e.id, { x: drag.x, y: e.position.y, z: drag.z }, e.rotationDeg);
    setDrag(null);
  };

  return (
    <svg
      ref={svgRef}
      viewBox={`${String(SITE.x0)} ${String(SITE.z0)} ${String(SITE.x1 - SITE.x0)} ${String(SITE.z1 - SITE.z0)}`}
      className="h-full w-full touch-none select-none bg-[#0b0d12]"
      role="img"
      aria-label="Warehouse floor plan"
      data-testid="twin-plan"
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerDown={() => p.onSelect(null)}
    >
      <rect
        x={-40_000}
        y={-25_000}
        width={80_000}
        height={50_000}
        fill="#2b2f36"
        stroke="#9ca3af"
        strokeWidth={300}
      />
      {p.layers.heatmap && heatUrl && (
        <image
          href={heatUrl}
          x={-40_000}
          y={-25_000}
          width={80_000}
          height={50_000}
          preserveAspectRatio="none"
          opacity={0.7}
        />
      )}
      {p.layers.zones &&
        zones.map((z) => {
          const f = footprint(z, models);
          return (
            <g key={z.id} onPointerDown={onDown(z)} data-entity={z.id}>
              <rect
                x={f.x + 150}
                y={f.z + 150}
                width={f.w - 300}
                height={f.d - 300}
                fill="none"
                stroke="#a78bfa"
                strokeOpacity={0.5}
                strokeWidth={120}
                strokeDasharray="600 300"
              />
              {p.layers.labels && (
                <text x={f.x + 700} y={f.z + 1600} fill="#c4b5fd" fontSize={1300}>
                  {z.name}
                </text>
              )}
            </g>
          );
        })}
      {things.map((e) => {
        const f = footprint(e, models);
        const at = pos(e);
        const st = p.view.states.get(e.id);
        const dx = at.x - e.position.x;
        const dz = at.z - e.position.z;
        return (
          <g
            key={e.id}
            onPointerDown={onDown(e)}
            data-entity={e.id}
            style={{ cursor: p.edit.enabled ? "move" : "pointer" }}
          >
            <title>{`${e.tag} ${e.name}: ${st?.state ?? "unknown"}`}</title>
            <rect
              x={f.x + dx}
              y={f.z + dz}
              width={f.w}
              height={f.d}
              fill={CATEGORY_FILL[p.categoryOf(e.kind)] ?? "#4b5563"}
              stroke={p.selected === e.id ? "#e9d5ff" : "#111827"}
              strokeWidth={p.selected === e.id ? 250 : 60}
            />
            {p.layers.status && (
              <circle
                cx={at.x}
                cy={at.z}
                r={st?.state === "unmonitored" ? 250 : 450}
                fill={STATE_COLORS[st?.state ?? "unknown"]}
                stroke={st?.impactedBy ? STATE_COLORS.impacted : "#0b0d12"}
                strokeWidth={st?.impactedBy ? 260 : 80}
              />
            )}
          </g>
        );
      })}
      {p.layers.dependencies && sel && (
        <g pointerEvents="none">
          {(
            [
              [p.dependencies.upstream, "#60a5fa"],
              [p.dependencies.downstream, STATE_COLORS.impacted],
            ] as const
          ).flatMap(([ids, color]) =>
            ids.map((id) => {
              const t = p.view.model.entities.get(id);
              return t ? (
                <line
                  key={`${color}-${id}`}
                  x1={sel.position.x}
                  y1={sel.position.z}
                  x2={t.position.x}
                  y2={t.position.z}
                  stroke={color}
                  strokeWidth={140}
                  strokeOpacity={0.85}
                />
              ) : null;
            }),
          )}
        </g>
      )}
      {sel && p.layers.labels && (
        <text
          x={sel.position.x + 700}
          y={sel.position.z - 700}
          fill="#f5f3ff"
          fontSize={1100}
          pointerEvents="none"
        >
          {sel.tag}
        </text>
      )}
    </svg>
  );
}
