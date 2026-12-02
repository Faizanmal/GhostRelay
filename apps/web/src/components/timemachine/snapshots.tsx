"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  verifySnapshot,
  type Cut,
  type SnapshotRecord,
  type SuspectPolicy,
} from "@ghostrelay/timemachine";
import { Badge, Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import type { TimeMachineApp } from "@/lib/timemachine/runtime";
import { iso } from "./common";

type Verdict = { ok: true } | { ok: false; text: string };

export function Snapshots({
  app,
  cut,
  suspect,
  onOpen,
  onAttach,
}: {
  app: TimeMachineApp;
  cut: Cut;
  suspect: SuspectPolicy;
  onOpen: (cut: Cut, suspect: SuspectPolicy) => void;
  onAttach: (id: string) => void;
}) {
  const [list, setList] = useState<SnapshotRecord[]>([]);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    app.store
      .listSnapshots()
      .then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [app]);
  useEffect(reload, [reload]);

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(null);
    app
      .snapshot(String(f.get("name")), String(f.get("note") ?? ""), cut, suspect)
      .then((s) => {
        onAttach(s.id);
        reload();
        e.currentTarget.reset();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  const verify = (s: SnapshotRecord) => {
    const v = verifySnapshot(app.replayer, s);
    setVerdicts((x) => ({
      ...x,
      [s.id]: v.ok ? { ok: true } : { ok: false, text: `${v.reason}: ${v.detail}` },
    }));
  };

  return (
    <Card title="Snapshots">
      <div className="flex flex-col gap-3 text-sm">
        <Notice>
          A snapshot records a cut and the state hash it produced. Opening it recomputes the state
          from the signed ledger, so a snapshot can never show stale or altered data. Snapshots are
          local working data, not ledger facts.
        </Notice>
        <form onSubmit={create} className="flex flex-wrap items-end gap-2">
          <Field label="Name" name="name" required maxLength={120} data-testid="tm-snap-name" />
          <Field label="Note" name="note" maxLength={500} />
          <Button type="submit" data-testid="tm-snap-create">
            Snapshot current view
          </Button>
        </form>
        <ErrorText message={error} />
        <ul className="flex flex-col divide-y divide-border" data-testid="tm-snapshots">
          {list.map((s) => {
            const v = verdicts[s.id];
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted">
                    {s.cut.kind} cut, {s.eventCount} events, hash {s.stateHash.slice(0, 10)},{" "}
                    {iso(s.createdAt)}
                    {s.suspect === "include" ? ", as believed then" : ""}
                  </p>
                  {s.note && <p className="text-xs">{s.note}</p>}
                  {v && (
                    <p className={`text-xs ${v.ok ? "text-ok" : "text-bad"}`} role="status">
                      {v.ok ? "Verified: recomputed state matches." : `Does not match: ${v.text}`}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Badge
                    tone={
                      s.cut.kind === "causal" || s.cut.kind === "received" ? "accepted" : "pending"
                    }
                  >
                    {s.cut.kind === "causal" || s.cut.kind === "received"
                      ? "stable"
                      : "position-based"}
                  </Badge>
                  <Button variant="secondary" onClick={() => verify(s)}>
                    Verify
                  </Button>
                  <Button variant="secondary" onClick={() => onOpen(s.cut, s.suspect)}>
                    Open
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      app.store
                        .deleteSnapshot(s.id)
                        .then(reload, (e: unknown) => setError(String(e)));
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            );
          })}
          {list.length === 0 && <li className="py-2 text-muted">No snapshots yet.</li>}
        </ul>
      </div>
    </Card>
  );
}
