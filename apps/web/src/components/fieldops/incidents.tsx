"use client";

import { useState, type FormEvent } from "react";
import { actorName, listWorkOrders } from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import {
  ConflictNote,
  Empty,
  Pill,
  RecordLink,
  SyncMark,
  formText,
  txt,
  useRunner,
  type ViewProps,
} from "./common";

/** Mirrors the kernel incident state machine (ADR 0021); the projection is the authority. */
const NEXT: Record<string, ("acknowledged" | "mitigating" | "resolved" | "closed")[]> = {
  declared: ["acknowledged", "mitigating", "resolved"],
  acknowledged: ["mitigating", "resolved"],
  mitigating: ["resolved"],
  resolved: ["mitigating", "closed"],
  closed: [],
};

export function IncidentsView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const [showClosed, setShowClosed] = useState(false);
  const k = v.rt.kernel;
  const rows = k
    .rows("rm_incidents")
    .filter((i) => showClosed || i["state"] !== "closed")
    .sort((a, b) => Number(b["severity"]) - Number(a["severity"]) || a.id.localeCompare(b.id));
  const declare = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run({
      op: "incident.declare",
      title: formText(f, "title"),
      severity: Number(f.get("severity")),
      assetId: formText(f, "assetId") || null,
    }).then((id) => {
      if (id) form.reset();
    });
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card
        title="Incidents"
        actions={
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />{" "}
            show closed
          </label>
        }
      >
        <ul className="flex flex-col divide-y divide-border text-sm" data-testid="incident-list">
          {rows.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex items-center gap-2">
                <RecordLink
                  target={{ type: "incident", id: i.id }}
                  label={txt(i["title"])}
                  open={v.open}
                />
                <SyncMark count={v.unsynced.get(`incident:${i.id}`)} />
              </span>
              <span className="flex items-center gap-2">
                <Pill
                  value={
                    i["severityConflict"] === true
                      ? "conflict"
                      : Number(i["severity"]) >= 4
                        ? "critical"
                        : Number(i["severity"]) >= 3
                          ? "high"
                          : "normal"
                  }
                  label={`sev ${txt(i["severity"])}`}
                />
                <Pill value={txt(i["state"])} />
              </span>
            </li>
          ))}
          {!rows.length && <Empty>No open incidents.</Empty>}
        </ul>
      </Card>
      <Card title="Declare incident">
        <form className="flex flex-col gap-2" onSubmit={declare}>
          <Field
            label="Declare incident"
            name="title"
            required
            maxLength={200}
            data-testid="incident-title"
          />
          <Select label="Severity" name="severity" defaultValue="3">
            {[1, 2, 3, 4, 5].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select label="Asset" name="assetId" defaultValue="">
            <option value="">None</option>
            {k
              .rows("rm_assets")
              .filter((a) => a["retired"] !== true)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {txt(a["name"])}
                </option>
              ))}
          </Select>
          <Button type="submit" disabled={busy}>
            Declare
          </Button>
          <ErrorText message={error} />
        </form>
      </Card>
    </div>
  );
}

export function IncidentDetail({ v, id }: { v: ViewProps; id: string }) {
  const { run, error, busy } = useRunner(v.rt);
  const [note, setNote] = useState("");
  const k = v.rt.kernel;
  const i = k.get("rm_incidents", id);
  if (!i) return <Empty>This incident is not in the local ledger yet.</Empty>;
  const state = txt(i["state"]);
  const notes =
    (i["notes"] as unknown as { noteId: string; text: string; by: string }[] | undefined) ?? [];
  const linked = listWorkOrders(k).filter((w) => w["originKey"] === `incident:${id}`);
  const assetId = typeof i["assetId"] === "string" ? i["assetId"] : null;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Pill value={state} />
        <Pill
          value={Number(i["severity"]) >= 4 ? "critical" : "high"}
          label={`severity ${txt(i["severity"])}`}
        />
        {assetId && (
          <RecordLink
            target={{ type: "asset", id: assetId }}
            label={`asset: ${txt(k.get("rm_assets", assetId)?.["name"]) || assetId}`}
            open={v.open}
          />
        )}
        <span className="text-xs text-muted">declared by {actorName(k, txt(i["declaredBy"]))}</span>
      </div>
      {i["severityConflict"] === true && (
        <ConflictNote>
          Concurrent severity changes: treated as the most severe ({txt(i["severity"])}).
        </ConflictNote>
      )}
      <div className="flex flex-wrap gap-2">
        {(NEXT[state] ?? []).map((to) => (
          <Button
            key={to}
            variant="secondary"
            disabled={busy}
            onClick={() => void run({ op: "incident.transition", incidentId: id, to })}
          >
            {to}
          </Button>
        ))}
        <select
          aria-label="Change severity"
          value=""
          onChange={(e) =>
            e.target.value &&
            void run({ op: "incident.severity", incidentId: id, severity: Number(e.target.value) })
          }
          className="min-h-10 rounded-md border border-border bg-background px-2"
        >
          <option value="">Change severity…</option>
          {[1, 2, 3, 4, 5].map((s) => (
            <option key={s} value={s}>
              severity {s}
            </option>
          ))}
        </select>
      </div>
      <section aria-label="Incident log" className="flex flex-col gap-1">
        <h3 className="font-medium">Log</h3>
        <ul className="flex flex-col gap-1">
          {notes.map((n) => (
            <li key={n.noteId}>
              <span className="text-xs text-muted">{actorName(k, n.by)}: </span>
              {n.text}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim())
              void run({ op: "incident.note", incidentId: id, text: note.trim() }).then(
                (r) => r && setNote(""),
              );
          }}
        >
          <input
            aria-label="Log entry"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            placeholder="What happened, what was done"
            className="min-h-10 flex-1 rounded-md border border-border bg-background px-2"
          />
          <Button type="submit" variant="secondary">
            Add
          </Button>
        </form>
      </section>
      <section aria-label="Linked work orders" className="flex flex-col gap-1">
        <h3 className="font-medium">Work orders</h3>
        {linked.map((w) => (
          <span key={w.id} className="flex items-center justify-between gap-2">
            <RecordLink
              target={{ type: "workorder", id: w.id }}
              label={txt(w["title"])}
              open={v.open}
            />
            <Pill value={txt(w["status"])} />
          </span>
        ))}
        {state !== "closed" && (
          <Button
            variant="secondary"
            onClick={() =>
              void run({
                op: "workorder.create",
                title: `Respond: ${txt(i["title"])}`,
                priority: Number(i["severity"]) >= 4 ? "critical" : "high",
                assetId,
                ...(assetId ? {} : { siteId: k.rows("rm_sites")[0]?.id ?? "site-main" }),
                dueDay: v.today,
                requiresApproval: true,
                origin: { type: "incident", id },
              }).then((woId) => woId && v.open({ type: "workorder", id: woId }))
            }
          >
            Create work order from incident
          </Button>
        )}
      </section>
      <ErrorText message={error} />
    </div>
  );
}
