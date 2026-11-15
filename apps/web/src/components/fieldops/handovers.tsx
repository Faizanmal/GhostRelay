"use client";

import type { FormEvent } from "react";
import { SHIFTS, actorName, listWorkOrders, type Target } from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Select } from "@/components/ui";
import {
  DayField,
  Empty,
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

type OpenItem = { type: "workorder" | "incident" | "task" | "inspection"; id: string };

function openItems(v: ViewProps): (OpenItem & { label: string })[] {
  const k = v.rt.kernel;
  return [
    ...listWorkOrders(k, { openOnly: true }).map((w) => ({
      type: "workorder" as const,
      id: w.id,
      label: `Work order: ${txt(w["title"])} (${txt(w["status"])})`,
    })),
    ...k
      .rows("rm_incidents")
      .filter((i) => i["state"] !== "closed")
      .map((i) => ({
        type: "incident" as const,
        id: i.id,
        label: `Incident: ${txt(i["title"])} (${txt(i["state"])})`,
      })),
  ];
}

export function HandoversView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const k = v.rt.kernel;
  const me = v.rt.meta.actor;
  const items = openItems(v);
  const rows = k
    .rows("fo_handovers")
    .sort(
      (a, b) =>
        Number(b["shiftDay"]) - Number(a["shiftDay"]) ||
        Number(b["submittedWall"]) - Number(a["submittedWall"]),
    );
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const chosen = f.getAll("item").map((x) => {
      const [type = "", id = ""] = String(x).split("|");
      return { type, id } as OpenItem;
    });
    void run({
      op: "handover.submit",
      shiftDay: formDay(f, "shiftDay") ?? v.today,
      shift: formText(f, "shift") as (typeof SHIFTS)[number],
      siteId: formText(f, "siteId"),
      toTeamId: formText(f, "toTeamId") || null,
      summary: formText(f, "summary"),
      openItems: chosen,
    }).then((id) => {
      if (id) form.reset();
    });
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <Card title="Shift handovers">
        <ul className="flex flex-col divide-y divide-border text-sm" data-testid="handover-list">
          {rows.map((h) => {
            const acks = h["acks"] as unknown as { by: string }[];
            const mine = h["author"] === me;
            return (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <RecordLink
                    target={{ type: "handover", id: h.id }}
                    label={`${dayText(h["shiftDay"])} ${txt(h["shift"])} shift`}
                    open={v.open}
                  />
                  <span className="text-xs text-muted">
                    by {actorName(k, txt(h["author"]))} · {(h["openItems"] as unknown[]).length}{" "}
                    open items
                  </span>
                  <SyncMark count={v.unsynced.get(`handover:${h.id}`)} />
                </span>
                <span className="flex items-center gap-2">
                  <Pill
                    value={acks.length ? "acknowledged" : "due"}
                    label={
                      acks.length
                        ? `acknowledged by ${acks.map((a) => actorName(k, a.by)).join(", ")}`
                        : "awaiting acknowledgement"
                    }
                  />
                  {!mine && !acks.some((a) => a.by === me) && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void run({ op: "handover.acknowledge", handoverId: h.id })}
                    >
                      Acknowledge
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
          {!rows.length && <Empty>No handovers yet.</Empty>}
        </ul>
        <ErrorText message={error} />
      </Card>
      <Card title="Hand over my shift">
        <form className="flex flex-col gap-2" onSubmit={submit}>
          <div className="grid grid-cols-2 gap-2">
            <DayField label="Shift day" name="shiftDay" defaultValue={v.today} />
            <Select label="Shift" name="shift" defaultValue="day">
              {SHIFTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Select label="Site" name="siteId">
              {k.rows("rm_sites").map((s) => (
                <option key={s.id} value={s.id}>
                  {txt(s["name"])}
                </option>
              ))}
            </Select>
            <Select label="To team" name="toTeamId" defaultValue="">
              <option value="">Anyone</option>
              {k.rows("fo_teams").map((t) => (
                <option key={t.id} value={t.id}>
                  {txt(t["name"])}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span>Summary</span>
            <textarea
              name="summary"
              required
              maxLength={4000}
              className="min-h-24 rounded-md border border-border bg-background p-2"
              data-testid="handover-summary"
            />
          </label>
          <fieldset className="flex max-h-48 flex-col gap-1 overflow-auto text-xs">
            <legend className="mb-1 text-sm">Open items to pass on</legend>
            {items.map((it) => (
              <label key={`${it.type}|${it.id}`} className="flex items-start gap-2">
                <input type="checkbox" name="item" value={`${it.type}|${it.id}`} defaultChecked />{" "}
                {it.label}
              </label>
            ))}
            {!items.length && <span className="text-muted">Nothing open.</span>}
          </fieldset>
          <Button type="submit" disabled={busy}>
            Submit handover
          </Button>
        </form>
      </Card>
    </div>
  );
}

export function HandoverDetail({ v, id }: { v: ViewProps; id: string }) {
  const k = v.rt.kernel;
  const h = k.get("fo_handovers", id);
  if (!h) return <Empty>This handover is not in the local ledger yet.</Empty>;
  const open = h["openItems"] as unknown as Target[];
  const acks = h["acks"] as unknown as { by: string; note: string; event: string }[];
  const title = (t: Target) =>
    txt(
      k.get(
        t.type === "workorder"
          ? "fo_workorders"
          : t.type === "incident"
            ? "rm_incidents"
            : t.type === "task"
              ? "rm_tasks"
              : "rm_inspections",
        t.id,
      )?.["title"],
    ) || t.id;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-xs text-muted">
        {dayText(h["shiftDay"])} · {txt(h["shift"])} shift · by {actorName(k, txt(h["author"]))}
      </p>
      <p className="whitespace-pre-wrap">{txt(h["summary"])}</p>
      <ul>
        {open.map((t) => (
          <li key={`${t.type}:${t.id}`}>
            <RecordLink target={t} label={`${t.type}: ${title(t)}`} open={v.open} />
          </li>
        ))}
      </ul>
      <ul className="text-xs text-muted">
        {acks.map((a) => (
          <li key={a.event}>
            Acknowledged by {actorName(k, a.by)}
            {a.note ? `: ${a.note}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
