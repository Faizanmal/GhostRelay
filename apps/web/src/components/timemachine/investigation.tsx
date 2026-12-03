"use client";
import { useEffect, useState, type FormEvent } from "react";
import {
  addFindings,
  addNote,
  exportWorkspace,
  importWorkspace,
  newWorkspace,
  unpinEvent,
  type Cut,
  type InvestigationWorkspace,
  type SuspectPolicy,
} from "@ghostrelay/timemachine";
import { Badge, Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import { toStored, type InvestigationReport } from "@/lib/timemachine/assistant";
import type { TimeMachineApp } from "@/lib/timemachine/runtime";
import { download, iso, short } from "./common";

export function Investigation({
  app,
  workspace,
  setWorkspace,
  cut,
  suspect,
  selectedAsset,
  onJump,
  onSession,
}: {
  app: TimeMachineApp;
  workspace: InvestigationWorkspace | null;
  setWorkspace: (w: InvestigationWorkspace | null) => void;
  cut: Cut;
  suspect: SuspectPolicy;
  selectedAsset: string;
  onJump: (eventId: string) => void;
  onSession: () => void;
}) {
  const [list, setList] = useState<InvestigationWorkspace[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    app.store
      .listWorkspaces()
      .then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [app, workspace]);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const update = (fn: (w: InvestigationWorkspace) => InvestigationWorkspace) => {
    if (!workspace) return;
    try {
      const next = fn(workspace);
      setWorkspace(next);
      app.saveWorkspace(next).catch(fail);
    } catch (e) {
      fail(e);
    }
  };

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(null);
    try {
      const w = newWorkspace({
        id: `inv-${crypto.randomUUID().slice(0, 12)}`,
        title: String(f.get("title")),
        at: Date.now(),
        assetIds: selectedAsset ? [selectedAsset] : [],
      });
      setWorkspace(w);
      app.saveWorkspace(w).catch(fail);
    } catch (err) {
      fail(err);
    }
  };

  const ask = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    app
      .investigate(
        cut,
        String(f.get("q")),
        {
          assetId: selectedAsset || (workspace?.scope.assetIds[0] ?? null),
          incidentId: workspace?.scope.incidentId ?? null,
        },
        suspect,
      )
      .then(setReport, fail)
      .finally(() => setBusy(false));
  };

  const onImport = (file: File | undefined) => {
    if (!file) return;
    file
      .text()
      .then((t) => {
        const imp = importWorkspace(JSON.parse(t) as unknown);
        return Promise.all(imp.snapshots.map((s) => app.store.putSnapshot(s))).then(() => {
          setWorkspace(imp.workspace);
          return app.saveWorkspace(imp.workspace);
        });
      })
      .catch(fail);
  };

  if (!workspace)
    return (
      <Card title="Investigation workspace">
        <div className="flex flex-col gap-3 text-sm">
          <Notice>
            A workspace keeps what you pinned, noted and concluded while investigating an incident.
            It stays on this device and exports as one verifiable file. It is working data, not
            signed evidence.
          </Notice>
          <form onSubmit={create} className="flex flex-wrap items-end gap-2">
            <Field
              label="Title"
              name="title"
              required
              maxLength={200}
              defaultValue="Incident investigation"
              data-testid="tm-inv-title"
            />
            <Button type="submit" data-testid="tm-inv-create">
              Open workspace
            </Button>
          </form>
          <ErrorText message={error} />
          <ul className="flex flex-col divide-y divide-border">
            {list.map((w) => (
              <li key={w.id} className="flex items-center justify-between py-2">
                <span>
                  {w.title} <span className="text-xs text-muted">updated {iso(w.updatedAt)}</span>
                </span>
                <Button variant="secondary" onClick={() => setWorkspace(w)}>
                  Open
                </Button>
              </li>
            ))}
          </ul>
          <label className="text-xs text-muted">
            Import an exported workspace (digest is verified)
            <input
              type="file"
              accept="application/json"
              className="mt-1 block"
              onChange={(e) => onImport(e.target.files?.[0])}
            />
          </label>
        </div>
      </Card>
    );

  return (
    <Card
      title={`Investigation: ${workspace.title}`}
      actions={
        <div className="flex gap-2">
          <Button
            variant="secondary"
            data-testid="tm-inv-export"
            onClick={() => {
              app.store
                .listSnapshots()
                .then(
                  (s) =>
                    download(`investigation-${workspace.id}.json`, exportWorkspace(workspace, s)),
                  fail,
                );
            }}
          >
            Export
          </Button>
          <Button variant="secondary" onClick={onSession}>
            Record session
          </Button>
          <Button variant="secondary" onClick={() => setWorkspace(null)}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-sm" data-testid="tm-investigation">
        <ErrorText message={error} />
        <p className="text-xs text-muted">
          Scope: {workspace.scope.assetIds.join(", ") || "whole workspace"}.{" "}
          {workspace.pinned.length} pinned event(s), {workspace.snapshotIds.length} snapshot(s),{" "}
          {workspace.scenarios.length} scenario(s).
        </p>

        <section aria-label="Assistant">
          <h3 className="font-medium">Ask GhostMind about this cut</h3>
          <form onSubmit={ask} className="mt-1 flex flex-wrap items-end gap-2">
            <Field
              label="Question"
              name="q"
              required
              maxLength={500}
              defaultValue="What happened and what is uncertain?"
              data-testid="tm-ask-q"
            />
            <Button type="submit" disabled={busy} data-testid="tm-ask">
              {busy ? "Working" : "Investigate"}
            </Button>
          </form>
          {report && (
            <div
              className="mt-2 flex flex-col gap-2 rounded border border-border p-3"
              data-testid="tm-report"
            >
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {report.label}
                <Badge>
                  {report.origin === "model"
                    ? `model: ${report.provider ?? ""}`
                    : "rule-based digest, no model"}
                </Badge>
              </p>
              {report.modelNote && <p className="text-xs text-muted">{report.modelNote}</p>}
              <ul className="flex flex-col gap-1">
                {report.findings.map((f) => (
                  <li key={f.id}>
                    <Badge>{f.kind}</Badge> {f.statement}
                    {f.refs.length > 0 && (
                      <span className="text-xs text-muted ml-1">({f.refs.join(", ")})</span>
                    )}
                  </li>
                ))}
              </ul>
              {report.rejected.length > 0 && (
                <p className="text-xs text-warn">
                  {report.rejected.length} claim(s) rejected:{" "}
                  {report.rejected.map((r) => r.reason).join("; ")}
                </p>
              )}
              <Button
                variant="secondary"
                onClick={() =>
                  update((w) => addFindings(w, toStored(report, cut, Date.now()), Date.now()))
                }
              >
                Save findings to investigation
              </Button>
            </div>
          )}
        </section>

        <section aria-label="Pinned events">
          <h3 className="font-medium">Pinned events ({workspace.pinned.length})</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {workspace.pinned.map((p) => (
              <li key={p.eventId} className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  className="underline text-accent-fg"
                  onClick={() => onJump(p.eventId)}
                >
                  {short(p.eventId)}
                </button>
                <span>{p.note}</span>
                <button
                  type="button"
                  className="text-bad hover:underline"
                  onClick={() => update((w) => unpinEvent(w, p.eventId, Date.now()))}
                >
                  unpin
                </button>
              </li>
            ))}
            {workspace.pinned.length === 0 && (
              <li className="text-muted">
                Click &quot;Pin to investigation&quot; on an event to add it here.
              </li>
            )}
          </ul>
        </section>

        <section aria-label="Notes">
          <h3 className="font-medium">Investigation notes ({workspace.notes.length})</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              update((w) =>
                addNote(
                  w,
                  {
                    id: `n-${crypto.randomUUID().slice(0, 8)}`,
                    text: String(f.get("note")),
                    author: "you",
                  },
                  Date.now(),
                ),
              );
              (e.target as HTMLFormElement).reset();
            }}
            className="mt-1 flex gap-2"
          >
            <textarea
              name="note"
              maxLength={2000}
              placeholder="Add a note..."
              className="flex-1 resize-none rounded border border-border bg-background px-2 py-1 text-xs"
              rows={2}
            />
            <Button type="submit">Add</Button>
          </form>
          <ul className="mt-1 flex flex-col gap-1">
            {workspace.notes.map((n) => (
              <li key={n.id} className="rounded border border-border/60 p-2 text-xs">
                <p className="text-muted">{n.author}</p>
                <p>{n.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-label="Findings from the assistant">
          <h3 className="font-medium">Findings ({workspace.findings.length})</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {workspace.findings.map((f) => (
              <li key={f.id} className="rounded border border-border/60 p-2 text-xs">
                <p className="flex gap-2">
                  <Badge>{f.kind}</Badge>
                  <Badge tone={f.scope === "scenario" ? "pending" : "accepted"}>{f.scope}</Badge>
                  <Badge>{f.origin === "model" ? "model" : "rule"}</Badge>
                  {f.confidence && <Badge>{f.confidence}</Badge>}
                </p>
                <p className="mt-1">{f.statement}</p>
                {f.source && <p className="text-muted">{f.source}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Card>
  );
}
