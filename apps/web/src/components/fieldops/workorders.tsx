"use client";

import { useState, type FormEvent } from "react";
import type { Row } from "@ghostrelay/kernel/core";
import {
  WORKORDER_STATES,
  WORKORDER_TRANSITIONS,
  actorName,
  knownActors,
  listWorkOrders,
  workOrderDetail,
  type WorkOrderState,
} from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import {
  ConflictNote,
  DayField,
  Empty,
  PRIORITY_OPTIONS,
  Pill,
  RecordLink,
  SyncMark,
  dayText,
  formDay,
  formText,
  txt,
  useRunner,
  type ViewProps,
} from "./common";

const LABEL: Partial<Record<WorkOrderState, string>> = {
  in_progress: "Start work",
  on_hold: "Put on hold",
  completed: "Mark completed",
  closed: "Close",
  cancelled: "Cancel",
};

export function WorkOrderRow({ v, w }: { v: ViewProps; w: Row }) {
  const conflict = [
    "assignmentConflict",
    "priorityConflict",
    "dueConflict",
    "approvalConflict",
    "statusConflict",
  ].some((k) => w[k] === true);
  const overdue =
    typeof w["dueDay"] === "number" &&
    w["dueDay"] < v.today &&
    ["open", "in_progress", "on_hold"].includes(txt(w["status"]));
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-2 py-2"
      data-testid={`wo-${w.id}`}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <Pill value={txt(w["priority"])} />
        <RecordLink
          target={{ type: "workorder", id: w.id }}
          label={txt(w["title"])}
          open={v.open}
        />
        <SyncMark count={v.unsynced.get(`workorder:${w.id}`)} />
        {conflict && <Pill value="conflict" label="conflict" />}
      </span>
      <span className="flex items-center gap-2 text-xs text-muted">
        {w["assignmentConflict"] === true
          ? "assignee unresolved"
          : txt(w["assignee"]) || "unassigned"}
        <span className={overdue ? "text-bad" : ""}>due {dayText(w["dueDay"])}</span>
        <Pill value={txt(w["status"])} />
      </span>
    </li>
  );
}

export function WorkOrdersView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const [status, setStatus] = useState("open-all");
  const [priority, setPriority] = useState("");
  const [assignee, setAssignee] = useState("");
  const [text, setText] = useState("");
  const k = v.rt.kernel;
  const list = listWorkOrders(k, {
    ...(status === "open-all" ? { openOnly: true } : status ? { status: [status] } : {}),
    ...(priority ? { priority: [priority] } : {}),
    ...(assignee === "__me" ? { assignee: v.rt.meta.actor } : assignee ? { assignee } : {}),
    text,
  });
  const assets = k.rows("rm_assets").filter((a) => a["retired"] !== true);
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const assetId = formText(f, "assetId") || null;
    void run({
      op: "workorder.create",
      title: formText(f, "title"),
      description: formText(f, "description"),
      priority: formText(f, "priority") as (typeof PRIORITY_OPTIONS)[number],
      assetId,
      ...(assetId ? {} : { siteId: formText(f, "siteId") }),
      dueDay: formDay(f, "dueDay"),
      requiresApproval: f.get("requiresApproval") === "on",
    }).then((id) => {
      if (id) {
        form.reset();
        v.open({ type: "workorder", id });
      }
    });
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card title="Work orders">
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <Field label="Search" value={text} onChange={(e) => setText(e.target.value)} />
          <Select
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            data-testid="wo-filter-status"
          >
            <option value="open-all">All open</option>
            <option value="">Any</option>
            {WORKORDER_STATES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </Select>
          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            data-testid="wo-filter-priority"
          >
            <option value="">Any</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
          <Select label="Assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Anyone</option>
            <option value="__me">Me</option>
            {knownActors(k).map((a) => (
              <option key={a} value={a}>
                {actorName(k, a)}
              </option>
            ))}
          </Select>
        </div>
        <ul className="flex flex-col divide-y divide-border text-sm" data-testid="workorder-list">
          {list.map((w) => (
            <WorkOrderRow key={w.id} v={v} w={w} />
          ))}
          {!list.length && <Empty>No work orders match.</Empty>}
        </ul>
      </Card>
      <Card title="New work order">
        <form className="flex flex-col gap-2" onSubmit={create}>
          <Field label="Title" name="title" required maxLength={200} data-testid="wo-title" />
          <label className="flex flex-col gap-1 text-sm">
            <span>Description</span>
            <textarea
              name="description"
              maxLength={4000}
              className="min-h-20 rounded-md border border-border bg-background p-2"
            />
          </label>
          <Select label="Priority" name="priority" defaultValue="normal" data-testid="wo-priority">
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
          <Select label="Asset" name="assetId" defaultValue="" data-testid="wo-asset">
            <option value="">No asset</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {txt(a["name"])}
              </option>
            ))}
          </Select>
          <Select label="Site (without asset)" name="siteId">
            {k.rows("rm_sites").map((s) => (
              <option key={s.id} value={s.id}>
                {txt(s["name"])}
              </option>
            ))}
          </Select>
          <DayField label="Due" name="dueDay" />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="requiresApproval"
              defaultChecked
              data-testid="wo-approval"
            />{" "}
            Needs supervisor approval
          </label>
          <Button type="submit" disabled={busy}>
            Create work order
          </Button>
          <ErrorText message={error} />
        </form>
      </Card>
    </div>
  );
}

type Cand = {
  v: { assignee: string | null; teamId: string | null } | string | number | null;
  actor: string;
};

export function WorkOrderDetail({ v, id }: { v: ViewProps; id: string }) {
  const { run, error, busy } = useRunner(v.rt);
  const [note, setNote] = useState("");
  const k = v.rt.kernel;
  const d = workOrderDetail(k, id);
  if (!d) return <Empty>This work order is not in the local ledger yet.</Empty>;
  const w = d.row;
  const status = txt(w["status"]) as WorkOrderState;
  const next = WORKORDER_TRANSITIONS[status].filter(
    (s) => !(s === "closed" && status === "completed" && w["requiresApproval"] === true),
  );
  const origin = w["origin"] as { type: "incident" | "inspection"; id: string } | null;
  const cands = (field: string) => (w[field] as unknown as Cand[] | undefined) ?? [];
  const teams = k.rows("fo_teams");
  const go = (to: WorkOrderState) =>
    void run({ op: "workorder.transition", workOrderId: id, to, note }).then(
      (r) => r && setNote(""),
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span data-testid="record-panel-status">
          <Pill value={status} />
        </span>
        <Pill value={txt(w["priority"])} />
        {w["requiresApproval"] === true && <Pill value="due" label="needs approval" />}
        <span className="text-muted">due {dayText(w["dueDay"])}</span>
        {typeof w["assetId"] === "string" && (
          <RecordLink
            target={{ type: "asset", id: w["assetId"] }}
            label={`asset: ${txt(k.get("rm_assets", w["assetId"])?.["name"]) || w["assetId"]}`}
            open={v.open}
          />
        )}
        {origin && (
          <RecordLink
            target={origin}
            label={`from ${origin.type}: ${txt(k.get(origin.type === "incident" ? "rm_incidents" : "rm_inspections", origin.id)?.["title"]) || origin.id}`}
            open={v.open}
          />
        )}
      </div>
      {txt(w["description"]) && (
        <p className="whitespace-pre-wrap text-sm">{txt(w["description"])}</p>
      )}
      {w["assignmentConflict"] === true && (
        <ConflictNote>
          Concurrent assignments:{" "}
          {cands("assignments")
            .map(
              (c) =>
                (typeof c.v === "object" && c.v
                  ? `${c.v.assignee ?? "nobody"}${c.v.teamId ? `/${c.v.teamId}` : ""}`
                  : "?") + ` (by ${c.actor})`,
            )
            .join(", ")}
          . Assign again to resolve.
        </ConflictNote>
      )}
      {w["priorityConflict"] === true && (
        <ConflictNote>
          Concurrent priorities (
          {cands("priorities")
            .map((c) => `${txt(c.v as string)} by ${c.actor}`)
            .join(", ")}
          ); treated as {txt(w["priority"])}.
        </ConflictNote>
      )}
      {w["dueConflict"] === true && (
        <ConflictNote>Concurrent due dates; the earliest applies.</ConflictNote>
      )}
      {w["approvalConflict"] === true && (
        <ConflictNote>
          Concurrent approval decisions: the rejection prevailed (deny-overrides).
        </ConflictNote>
      )}
      {w["statusConflict"] === true && (
        <ConflictNote>A concurrent status change was rejected; see the log below.</ConflictNote>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs">
          <span>Note</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            className="min-h-10 rounded-md border border-border bg-background px-2 text-sm"
            data-testid="wo-note"
          />
        </label>
        {next.map((s) => (
          <Button
            key={s}
            variant={s === "cancelled" ? "danger" : "secondary"}
            disabled={busy}
            onClick={() => go(s)}
          >
            {LABEL[s] ?? s}
          </Button>
        ))}
        {status === "completed" && w["requiresApproval"] === true && (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                void run({
                  op: "workorder.decide",
                  workOrderId: id,
                  decision: "approve",
                  note,
                }).then((r) => r && setNote(""))
              }
            >
              Approve
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void run({
                  op: "workorder.decide",
                  workOrderId: id,
                  decision: "reject",
                  note,
                }).then((r) => r && setNote(""))
              }
            >
              Reject
            </Button>
          </>
        )}
      </div>
      {status === "completed" && w["requiresApproval"] === true && (
        <p className="text-xs text-muted">
          Completed by {actorName(k, txt(w["completedBy"]))}. The approver must be someone else than
          the person who completed or is assigned to the work.
        </p>
      )}
      <ErrorText message={error} />
      <form
        key={`${txt(w["assignee"])}|${txt(w["teamId"])}|${txt(w["priority"])}|${txt(w["dueDay"])}`}
        className="grid gap-2 sm:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const assignee = formText(f, "assignee") || null;
          const teamId = formText(f, "teamId") || null;
          const priority = formText(f, "priority") as (typeof PRIORITY_OPTIONS)[number];
          const dueDay = formDay(f, "dueDay");
          void (async () => {
            if (
              assignee !== w["assignee"] ||
              teamId !== w["teamId"] ||
              w["assignmentConflict"] === true
            )
              await run({ op: "workorder.assign", workOrderId: id, assignee, teamId });
            if (priority !== w["priority"] || w["priorityConflict"] === true)
              await run({ op: "workorder.priority", workOrderId: id, priority });
            if (dueDay !== w["dueDay"] || w["dueConflict"] === true)
              await run({ op: "workorder.reschedule", workOrderId: id, dueDay });
          })();
        }}
      >
        <Select
          label="Assignee"
          name="assignee"
          defaultValue={txt(w["assignee"])}
          data-testid="wo-assignee"
        >
          <option value="">Nobody</option>
          {knownActors(k).map((a) => (
            <option key={a} value={a}>
              {actorName(k, a)}
            </option>
          ))}
        </Select>
        <Select label="Team" name="teamId" defaultValue={txt(w["teamId"])}>
          <option value="">No team</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {txt(t["name"])}
            </option>
          ))}
        </Select>
        <Select label="Priority" name="priority" defaultValue={txt(w["priority"])}>
          {PRIORITY_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </Select>
        <DayField label="Due" name="dueDay" defaultValue={w["dueDay"] as number | null} />
        <div className="flex items-end">
          <Button type="submit" variant="secondary" disabled={busy}>
            Save planning
          </Button>
        </div>
      </form>
      <section aria-label="Tasks" className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          Tasks ({d.progress.done}/{d.progress.total} finished)
        </h3>
        <div className="h-2 w-full overflow-hidden rounded bg-border" aria-hidden>
          <div
            className="h-full bg-ok"
            style={{
              width: `${d.progress.total ? Math.round((100 * d.progress.done) / d.progress.total) : 0}%`,
            }}
          />
        </div>
        <ul className="flex flex-col gap-1 text-sm" data-testid="wo-tasks">
          {d.tasks.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2">
              <RecordLink
                target={{ type: "task", id: t.id }}
                label={txt(t["title"])}
                open={v.open}
              />
              <span className="flex items-center gap-2 text-xs text-muted">
                {txt(t["assignee"]) || "unassigned"}
                <Pill value={txt(t["status"])} />
              </span>
            </li>
          ))}
        </ul>
        {!["closed", "cancelled", "approved"].includes(status) && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const title = formText(new FormData(form), "title");
              void run({
                op: "task.create",
                title,
                workOrderId: id,
                dueDay: (w["dueDay"] as number | null) ?? null,
              }).then(async (taskId) => {
                if (!taskId) return;
                form.reset();
                if (typeof w["assignee"] === "string")
                  await run({ op: "task.assign", taskId, assignee: w["assignee"] });
              });
            }}
          >
            <input
              name="title"
              required
              maxLength={200}
              aria-label="New task"
              placeholder="Add a task"
              className="min-h-10 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              data-testid="wo-task-title"
            />
            <Button type="submit" variant="secondary">
              Add task
            </Button>
          </form>
        )}
      </section>
      <section aria-label="Status log" className="text-xs">
        <h3 className="text-sm font-medium">Status log</h3>
        <ol className="flex flex-col gap-0.5">
          {(
            (w["history"] as unknown as
              | { from?: string; to: string; by: string; event: string; note: string }[]
              | undefined) ?? []
          ).map((h) => (
            <li key={h.event}>
              {h.from ? `${h.from} → ` : ""}
              {h.to} · {actorName(k, h.by)}
              {h.note ? ` · ${h.note}` : ""}
            </li>
          ))}
          {(
            (w["rejected"] as unknown as
              { event: string; reason: string; actor: string }[] | undefined) ?? []
          ).map((r) => (
            <li key={r.event} className="text-bad">
              rejected: {r.reason} ({actorName(k, r.actor)})
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
