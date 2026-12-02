"use client";
import { useEffect, useState } from "react";
import {
  compareCuts,
  type Comparison,
  type Cut,
  type SnapshotRecord,
  type SuspectPolicy,
} from "@ghostrelay/timemachine";
import { Button, Card, ErrorText, Notice, Select } from "@/components/ui";
import type { TimeMachineApp } from "@/lib/timemachine/runtime";
import { twinLens } from "@/lib/timemachine/twin-lens";
import { download, short } from "./common";

interface Choice {
  key: string;
  label: string;
  cut: Cut;
  suspect?: SuspectPolicy;
}

export function Compare({
  app,
  current,
  suspect,
  selectedEventId,
}: {
  app: TimeMachineApp;
  current: Cut;
  suspect: SuspectPolicy;
  selectedEventId: string | null;
}) {
  const [snaps, setSnaps] = useState<SnapshotRecord[]>([]);
  const [a, setA] = useState("start");
  const [b, setB] = useState("current");
  const [result, setResult] = useState<{
    cmp: Comparison;
    metrics: [string, number, number][];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    app.store.listSnapshots().then(setSnaps, () => undefined);
  }, [app]);

  const choices: Choice[] = [
    { key: "start", label: "Start (no events)", cut: { kind: "position", k: 0 } },
    { key: "current", label: "Current view", cut: current },
    {
      key: "head",
      label: "Latest (all events)",
      cut: { kind: "position", k: app.ledger.events.length },
    },
    ...(selectedEventId
      ? [
          {
            key: "event",
            label: `Causal past of ${short(selectedEventId)}`,
            cut: { kind: "causal", ids: [selectedEventId] } as Cut,
          },
        ]
      : []),
    ...snaps.map((s) => ({
      key: `snap:${s.id}`,
      label: `Snapshot: ${s.name}`,
      cut: s.cut,
      suspect: s.suspect,
    })),
  ];
  const pick = (k: string) => choices.find((c) => c.key === k) ?? choices[0];

  const run = () => {
    setError(null);
    try {
      const ca = pick(a);
      const cb = pick(b);
      if (!ca || !cb) return;
      const cmp = compareCuts(app.replayer, ca.cut, cb.cut, { suspect: ca.suspect ?? suspect });
      const ra = app.replayer.resolve(ca.cut, ca.suspect ?? suspect);
      const rb = app.replayer.resolve(cb.cut, cb.suspect ?? suspect);
      const la = twinLens(app.twinClock(ra)).evaluate(cmp.a);
      const lb = twinLens(app.twinClock(rb)).evaluate(cmp.b);
      const lens = twinLens(0);
      const ma = lens.metrics(la);
      const mb = lens.metrics(lb);
      setResult({
        cmp,
        metrics: Object.keys(ma).map(
          (k) => [k, ma[k] ?? 0, mb[k] ?? 0] as [string, number, number],
        ),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const d = result?.cmp.diff;
  return (
    <Card title="Before and after">
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label="Before"
            value={a}
            onChange={(e) => setA(e.target.value)}
            data-testid="tm-cmp-a"
          >
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
          <Select
            label="After"
            value={b}
            onChange={(e) => setB(e.target.value)}
            data-testid="tm-cmp-b"
          >
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
          <Button onClick={run} data-testid="tm-cmp-run">
            Compare
          </Button>
        </div>
        <ErrorText message={error} />
        {!result && (
          <Notice>
            Pick two points in history. Both states are recomputed from the signed ledger.
          </Notice>
        )}
        {result && d && (
          <div className="flex flex-col gap-3" data-testid="tm-diff">
            <p>
              {d.summary.added} added, {d.summary.removed} removed, {d.summary.changed} changed
              across {d.summary.tablesTouched} stores. {d.eventsAdded.length} events only in After,{" "}
              {d.eventsRemoved.length} only in Before.
            </p>
            <table className="text-xs" aria-label="Twin metrics before and after">
              <thead>
                <tr className="text-left text-muted">
                  <th className="pr-4">Twin metric</th>
                  <th className="pr-4">Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {result.metrics.map(([k, x, y]) => (
                  <tr key={k} className={x === y ? "" : "font-medium text-warn"}>
                    <td className="pr-4">{k}</td>
                    <td className="pr-4">{x}</td>
                    <td>{y}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.tables.map((t) => (
              <details key={t.table}>
                <summary className="cursor-pointer">
                  {t.table}: +{t.added.length} −{t.removed.length} ~{t.changed.length}
                </summary>
                <ul className="mt-1 flex flex-col gap-1 text-xs">
                  {t.added.slice(0, 20).map((r) => (
                    <li key={`a${r.id}`} className="text-ok">
                      + {r.id}
                    </li>
                  ))}
                  {t.removed.slice(0, 20).map((r) => (
                    <li key={`r${r.id}`} className="text-bad">
                      − {r.id}
                    </li>
                  ))}
                  {t.changed.slice(0, 20).map((c) => (
                    <li key={`c${c.id}`}>
                      ~ {c.id}:{" "}
                      {c.fields
                        .filter(
                          (f) =>
                            !["lastEvent", "history", "rejected", "rejectedCount"].includes(
                              f.field,
                            ),
                        )
                        .slice(0, 4)
                        .map(
                          (f) =>
                            `${f.field} ${JSON.stringify(f.before)?.slice(0, 40) ?? ""} → ${JSON.stringify(f.after)?.slice(0, 40) ?? ""}`,
                        )
                        .join("; ")}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                data-testid="tm-cmp-export"
                onClick={() =>
                  download(
                    `timemachine-diff-${result.cmp.artifact.digest.slice(0, 12)}.json`,
                    result.cmp.artifact,
                  )
                }
              >
                Export evidence artifact
              </Button>
              <span className="text-xs text-muted">
                digest {result.cmp.artifact.digest.slice(0, 16)}. Unsigned: seal it in TrustVault.
              </span>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
