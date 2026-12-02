"use client";
import { useMemo, useState } from "react";
import { CausalGraph, type PreparedEvent, type PreparedLedger } from "@ghostrelay/timemachine";
import { Card, Notice, Select } from "@/components/ui";
import { short } from "./common";

const COL = 56;
const ROW = 38;

/** Causal DAG around the selected event. Color: selected, ancestors, descendants, concurrent. */
export function CausalView({
  ledger,
  selected,
  onSelect,
}: {
  ledger: PreparedLedger;
  selected: PreparedEvent | null;
  onSelect: (id: string) => void;
}) {
  const [depth, setDepth] = useState(3);
  const graph = useMemo(() => new CausalGraph(ledger), [ledger]);
  const shown = useMemo(
    () => (selected ? graph.neighborhood(selected.id, depth) : []),
    [graph, selected, depth],
  );
  const layout = useMemo(() => graph.layout(shown), [graph, shown]);
  const rel = useMemo(() => {
    const m = new Map<string, string>();
    if (selected) for (const id of shown) m.set(id, graph.relation(selected.id, id));
    return m;
  }, [graph, selected, shown]);
  const conflicts = useMemo(() => graph.conflicts(20), [graph]);
  const pos = new Map(layout.nodes.map((n) => [n.id, n]));
  const color = (id: string): string => {
    const r = rel.get(id);
    return r === "same"
      ? "var(--accent)"
      : r === "before"
        ? "var(--ok)"
        : r === "after"
          ? "var(--warn)"
          : "var(--muted)";
  };
  return (
    <Card title="Causal dependencies">
      <div className="flex flex-col gap-3">
        <Select label="Hops shown" value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
          {[1, 2, 3, 5, 8].map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </Select>
        {!selected ? (
          <Notice>Select an event to see what it depended on and what depended on it.</Notice>
        ) : (
          <div
            className="overflow-auto rounded border border-border bg-background"
            data-testid="tm-causal"
          >
            <svg
              width={Math.max(300, layout.width * COL + 80)}
              height={Math.max(80, layout.devices.length * ROW + 30)}
              role="img"
              aria-label={`Causal graph of ${String(layout.nodes.length)} events around ${short(selected.id)}`}
            >
              {layout.edges.map((e) => {
                const a = pos.get(e.from);
                const b = pos.get(e.to);
                if (!a || !b) return null;
                return (
                  <line
                    key={`${e.from}-${e.to}`}
                    x1={a.x * COL + 30}
                    y1={a.y * ROW + 20}
                    x2={b.x * COL + 30}
                    y2={b.y * ROW + 20}
                    stroke={e.kind === "prev" ? "var(--border)" : "var(--accent)"}
                    strokeWidth={e.kind === "prev" ? 1.5 : 1}
                    strokeDasharray={e.kind === "dep" ? "3 2" : undefined}
                  />
                );
              })}
              {layout.nodes.map((n) => (
                <g key={n.id} onClick={() => onSelect(n.id)} style={{ cursor: "pointer" }}>
                  <circle
                    cx={n.x * COL + 30}
                    cy={n.y * ROW + 20}
                    r={selected.id === n.id ? 9 : 6}
                    fill={color(n.id)}
                  />
                  <title>{`${ledger.byId.get(n.id)?.event.header.type ?? ""} ${short(n.id)}`}</title>
                </g>
              ))}
            </svg>
          </div>
        )}
        <p className="text-xs text-muted">
          Rows are devices, columns are causal depth. Solid line: the author&apos;s own chain.
          Dashed: dependency on another device&apos;s event. Green: before the selected event.
          Amber: after. Gray: concurrent.
        </p>
        <div>
          <h3 className="text-sm font-medium">
            Concurrent edits to the same record ({conflicts.length}
            {conflicts.length >= 20 ? "+" : ""})
          </h3>
          <ul className="mt-1 flex flex-col gap-1 text-xs text-muted" data-testid="tm-conflicts">
            {conflicts.slice(0, 8).map((c) => (
              <li key={`${c.a}-${c.b}`}>
                {c.aggregate}:{" "}
                <button type="button" className="underline" onClick={() => onSelect(c.a)}>
                  {short(c.a)}
                </button>{" "}
                and{" "}
                <button type="button" className="underline" onClick={() => onSelect(c.b)}>
                  {short(c.b)}
                </button>
              </li>
            ))}
            {conflicts.length === 0 && (
              <li>None found. Every pair of edits to a record is ordered.</li>
            )}
          </ul>
          <p className="mt-1 text-xs text-muted">
            Concurrent edits are resolved by each projector&apos;s conflict policy (multi-value
            registers, disputed states). They are listed here so a person can check what the policy
            decided.
          </p>
        </div>
      </div>
    </Card>
  );
}
