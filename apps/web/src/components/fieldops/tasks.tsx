"use client";

import { useState, type FormEvent } from "react";
import { actorName, knownActors } from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import {
  ConflictNote,
  Empty,
  Pill,
  RecordLink,
  SyncMark,
  dayText,
  formText,
  txt,
  useRunner,
  type ViewProps,
} from "./common";

/** Mirrors the kernel task state machine (ADR 0021); the projection is the authority. */
const NEXT: Record<
  string,
  { to: "in_progress" | "blocked" | "done" | "verified" | "cancelled"; label: string }[]
> = {
  open: [
    { to: "in_progress", label: "Start" },
    { to: "cancelled", label: "Cancel" },
  ],
  assigned: [
    { to: "in_progress", label: "Start" },
    { to: "cancelled", label: "Cancel" },
  ],
  in_progress: [
    { to: "done", label: "Done" },
    { to: "blocked", label: "Blocked" },
    { to: "cancelled", label: "Cancel" },
  ],
  blocked: [
    { to: "in_progress", label: "Resume" },
    { to: "cancelled", label: "Cancel" },
  ],
  done: [
    { to: "verified", label: "Verify" },
    { to: "in_progress", label: "Reopen" },
  ],
};

export function TasksView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const [scope, setScope] = useState<"open" | "mine" | "all">("open");
  const k = v.rt.kernel;
  const rows = k
    .rows("rm_tasks")
    .filter((t) => {
      if (scope === "all") return true;
      if (scope === "mine") return t["assignee"] === v.rt.meta.actor;
      return !["verified", "cancelled"].includes(txt(t["status"]));
    })
    .sort(
      (a, b) =>
        txt(a["status"]).localeCompare(txt(b["status"])) ||
        txt(a["title"]).localeCompare(txt(b["title"])),
    );
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run({
      op: "task.create",
      title: formText(f, "title"),
      siteId: formText(f, "siteId") || "site-main",
    }).then((id) => {
      if (id) form.reset();
    });
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card
        title="Tasks"
        actions={
          <Select
            label="Show"
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
          >
            <option value="open">Open</option>
            <option value="mine">Assigned to me</option>
            <option value="all">All</option>
          </Select>
        }
      >
        <ul className="flex flex-col divide-y divide-border text-sm" data-testid="task-list">
          {rows.map((t) => {
            const wo = txt(k.get("fo_task_meta", t.id)?.["workOrderId"]);
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <RecordLink
                    target={{ type: "task", id: t.id }}
                    label={txt(t["title"])}
                    open={v.open}
                  />
                  {wo && (
                    <RecordLink
                      target={{ type: "workorder", id: wo }}
                      label={`(${txt(k.get("fo_workorders", wo)?.["title"]) || wo})`}
                      open={v.open}
                    />
                  )}
                  <SyncMark count={v.unsynced.get(`task:${t.id}`)} />
                </span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  {t["assignmentConflict"] === true
                    ? "assignee unresolved"
                    : txt(t["assignee"]) || "unassigned"}
                  <Pill value={txt(t["status"])} />
                </span>
              </li>
            );
          })}
          {!rows.length && <Empty>No tasks.</Empty>}
        </ul>
      </Card>
      <Card title="New task">
        <form className="flex flex-col gap-2" onSubmit={create}>
          <Field label="New task" name="title" required maxLength={200} data-testid="task-title" />
          <Select label="Site" name="siteId">
            {k.rows("rm_sites").map((s) => (
              <option key={s.id} value={s.id}>
                {txt(s["name"])}
              </option>
            ))}
          </Select>
          <Button type="submit" disabled={busy}>
            Create task
          </Button>
          <ErrorText message={error} />
        </form>
      </Card>
    </div>
  );
}

export function TaskDetail({ v, id }: { v: ViewProps; id: string }) {
  const { run, error, busy } = useRunner(v.rt);
  const [note, setNote] = useState("");
  const k = v.rt.kernel;
  const t = k.get("rm_tasks", id);
  if (!t) return <Empty>This task is not in the local ledger yet.</Empty>;
  const meta = k.get("fo_task_meta", id);
  const wo = txt(meta?.["workOrderId"]);
  const checklist =
    (t["checklist"] as unknown as { itemId: string; label: string; by: string[] }[] | undefined) ??
    [];
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Pill value={txt(t["status"])} />
        <Pill value={txt(t["priority"])} />
        <span className="text-muted">due {dayText(meta?.["dueDay"])}</span>
        {wo && (
          <RecordLink
            target={{ type: "workorder", id: wo }}
            label={`work order: ${txt(k.get("fo_workorders", wo)?.["title"]) || wo}`}
            open={v.open}
          />
        )}
      </div>
      {t["assignmentConflict"] === true && (
        <ConflictNote>Concurrent assignments; assign again to resolve.</ConflictNote>
      )}
      {t["statusConflict"] === true && (
        <ConflictNote>A concurrent status change was rejected.</ConflictNote>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs">
          <span>Note</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            className="min-h-10 rounded-md border border-border bg-background px-2 text-sm"
          />
        </label>
        {(NEXT[txt(t["status"])] ?? []).map((n) => (
          <Button
            key={n.to}
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run({ op: "task.transition", taskId: id, to: n.to, note }).then(
                (r) => r && setNote(""),
              )
            }
          >
            {n.label}
          </Button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const assignee = formText(new FormData(e.currentTarget), "assignee");
          if (assignee) void run({ op: "task.assign", taskId: id, assignee });
        }}
      >
        <Select label="Assignee" name="assignee" defaultValue={txt(t["assignee"])}>
          <option value="">Choose…</option>
          {knownActors(k).map((a) => (
            <option key={a} value={a}>
              {actorName(k, a)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary" disabled={busy}>
          Assign
        </Button>
      </form>
      <section aria-label="Checklist" className="flex flex-col gap-1">
        <h3 className="font-medium">Checklist</h3>
        <ul>
          {checklist.map((c) => (
            <li key={c.itemId}>
              ✓ {c.label} <span className="text-xs text-muted">({c.by.join(", ")})</span>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const label = formText(new FormData(form), "label");
            void run({
              op: "task.check",
              taskId: id,
              itemId: `chk-${
                label
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .slice(0, 40) || "item"
              }`,
              label,
            }).then((r) => r && form.reset());
          }}
        >
          <input
            name="label"
            required
            maxLength={200}
            aria-label="Checked step"
            placeholder="Record a completed step"
            className="min-h-10 flex-1 rounded-md border border-border bg-background px-2"
          />
          <Button type="submit" variant="secondary">
            Check off
          </Button>
        </form>
      </section>
      <ErrorText message={error} />
    </div>
  );
}
