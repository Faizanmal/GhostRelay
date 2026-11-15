"use client";

import { useState } from "react";
import {
  addDays,
  calendar,
  daysInMonth,
  formatDay,
  startOfMonth,
  startOfWeek,
  weekday,
  type CalendarEntry,
  type Target,
} from "@ghostrelay/fieldops";
import { Button, Card } from "@/components/ui";
import { Pill, type ViewProps } from "./common";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const KIND_LABEL: Record<CalendarEntry["kind"], string> = {
  workorder: "WO",
  task: "Task",
  inspection: "Insp",
  recurring: "Due",
  handover: "Handover",
};

function targetOf(e: CalendarEntry): Target | null {
  if (e.kind === "recurring") return { type: "asset", id: e.id.split("/")[1] ?? "" };
  return { type: e.kind, id: e.id };
}

export function CalendarView(v: ViewProps) {
  const [mode, setMode] = useState<"week" | "month">("week");
  const [anchor, setAnchor] = useState(v.today);
  const from = mode === "week" ? startOfWeek(anchor) : startOfWeek(startOfMonth(anchor));
  const days =
    mode === "week" ? 7 : Math.ceil((weekday(startOfMonth(anchor)) + daysInMonth(anchor)) / 7) * 7;
  const to = addDays(from, days - 1);
  const entries = calendar(v.rt.kernel, from, to, v.today);
  const byDay = new Map<number, CalendarEntry[]>();
  for (const e of entries) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);
  const step = (n: number) =>
    setAnchor((a) =>
      mode === "week" ? addDays(a, 7 * n) : addDays(startOfMonth(a), n > 0 ? daysInMonth(a) : -1),
    );
  return (
    <Card
      title={
        mode === "week" ? `Week of ${formatDay(from)}` : formatDay(startOfMonth(anchor)).slice(0, 7)
      }
      actions={
        <span className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => step(-1)}>
            Previous
          </Button>
          <Button variant="secondary" onClick={() => setAnchor(v.today)}>
            Today
          </Button>
          <Button variant="secondary" onClick={() => step(1)}>
            Next
          </Button>
          <Button
            variant="secondary"
            onClick={() => setMode((m) => (m === "week" ? "month" : "week"))}
          >
            {mode === "week" ? "Month view" : "Week view"}
          </Button>
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-7" data-testid="calendar">
        {WEEKDAYS.map((d) => (
          <div key={d} className="hidden text-center text-xs text-muted sm:block">
            {d}
          </div>
        ))}
        {Array.from({ length: days }, (_, i) => addDays(from, i)).map((day) => {
          const list = byDay.get(day) ?? [];
          const outside = mode === "month" && Math.floor(day / 100) !== Math.floor(anchor / 100);
          return (
            <div
              key={day}
              className={`min-h-20 rounded border p-1 text-xs ${day === v.today ? "border-accent" : "border-border"} ${outside ? "opacity-50" : ""} ${!list.length && mode === "week" ? "hidden sm:block" : ""}`}
              data-day={day}
            >
              <div className="mb-1 text-muted">
                <span className="sm:hidden">{WEEKDAYS[weekday(day)]} </span>
                {formatDay(day).slice(5)}
              </div>
              <ul className="flex flex-col gap-0.5">
                {list.map((e) => {
                  const t = targetOf(e);
                  return (
                    <li key={`${e.kind}:${e.id}`}>
                      <button
                        type="button"
                        className="w-full truncate text-left hover:underline"
                        title={e.title}
                        onClick={() => t && v.open(t)}
                      >
                        <Pill
                          value={e.status === "overdue" ? "overdue" : (e.priority ?? e.status)}
                          label={KIND_LABEL[e.kind]}
                        />{" "}
                        {e.title}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">
        Recurring inspections are computed on this device from template intervals and the last
        closed inspection; they are not stored events.
      </p>
    </Card>
  );
}
