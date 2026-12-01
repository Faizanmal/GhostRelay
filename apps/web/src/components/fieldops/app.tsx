"use client";

import { useCallback, useRef, useState } from "react";
import { dayOf, unsyncedByTarget, type Target } from "@ghostrelay/fieldops";
import type { SyncStatus } from "@ghostrelay/relaynet/browser";
import { Button } from "@/components/ui";
import type { Runtime } from "@/lib/field/runtime";
import { AssetDetail, AssetsView } from "./assets";
import { CalendarView } from "./calendar";
import { SyncMark, txt, type ViewProps } from "./common";
import { HandoverDetail, HandoversView } from "./handovers";
import { IncidentDetail, IncidentsView } from "./incidents";
import { InspectionDetail, InspectionsView } from "./inspections";
import { RelatedKnowledge } from "@/components/knowledge/related";
import { RecordExtras } from "./record";
import { TaskDetail, TasksView } from "./tasks";
import { TeamsView } from "./teams";
import { TodayView } from "./today";
import { WorkOrderDetail, WorkOrdersView } from "./workorders";

export type Section =
  | "today"
  | "assets"
  | "workorders"
  | "tasks"
  | "inspections"
  | "incidents"
  | "handovers"
  | "calendar"
  | "teams";

const SECTIONS: [Section, string][] = [
  ["today", "Today"],
  ["assets", "Assets"],
  ["workorders", "Work orders"],
  ["tasks", "Tasks"],
  ["inspections", "Inspections"],
  ["incidents", "Incidents"],
  ["handovers", "Handovers"],
  ["calendar", "Calendar"],
  ["teams", "Teams"],
];

function recordTitle(rt: Runtime, t: Target): string {
  const k = rt.kernel;
  switch (t.type) {
    case "asset":
      return `Asset: ${txt(k.get("rm_assets", t.id)?.["name"]) || t.id}`;
    case "workorder":
      return `Work order: ${txt(k.get("fo_workorders", t.id)?.["title"]) || t.id}`;
    case "task":
      return `Task: ${txt(k.get("rm_tasks", t.id)?.["title"]) || t.id}`;
    case "inspection":
      return `Inspection: ${txt(k.get("rm_inspections", t.id)?.["title"]) || t.id}`;
    case "incident":
      return `Incident: ${txt(k.get("rm_incidents", t.id)?.["title"]) || t.id}`;
    case "handover":
      return "Shift handover";
  }
}

function RecordPanel({
  v,
  target,
  onClose,
}: {
  v: ViewProps;
  target: Target;
  onClose: () => void;
}) {
  const body = {
    asset: () => <AssetDetail v={v} assetId={target.id} />,
    workorder: () => <WorkOrderDetail v={v} id={target.id} />,
    task: () => <TaskDetail v={v} id={target.id} />,
    inspection: () => <InspectionDetail v={v} id={target.id} />,
    incident: () => <IncidentDetail v={v} id={target.id} />,
    handover: () => <HandoverDetail v={v} id={target.id} />,
  }[target.type];
  return (
    <section
      aria-label="Record"
      className="rounded-lg border border-accent/60 bg-panel p-4 sm:p-5"
      data-testid="record-panel"
      data-record={`${target.type}:${target.id}`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          className="flex flex-wrap items-center gap-2 text-lg font-medium"
          data-testid="record-title"
        >
          {recordTitle(v.rt, target)}
          <SyncMark count={v.unsynced.get(`${target.type}:${target.id}`)} />
        </h2>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
      {body()}
      <div className="mt-4">
        <RecordExtras rt={v.rt} target={target} />
      </div>
      {target.type !== "handover" && (
        <div className="mt-4">
          <RelatedKnowledge rt={v.rt} target={target} />
        </div>
      )}
    </section>
  );
}

/** FieldOps: daily operations on the local ledger. `tick` changes whenever the kernel or sync node changes. */
export function FieldOpsApp({
  rt,
  status,
  tick,
}: {
  rt: Runtime;
  status: SyncStatus;
  tick: number;
}) {
  const [section, setSection] = useState<Section>("today");
  const [selected, setSelected] = useState<Target | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const open = useCallback((t: Target) => {
    setSelected(t);
    requestAnimationFrame(() =>
      top.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }, []);
  const v: ViewProps = {
    rt,
    today: dayOf(new Date()),
    unsynced: unsyncedByTarget(rt.kernel),
    open,
  };
  const roles = [...rt.kernel.memberRoles(rt.signer.deviceId, rt.meta.actor)];
  return (
    <div className="flex flex-col gap-4" ref={top} data-tick={tick}>
      <nav aria-label="FieldOps sections" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex min-w-max gap-1">
          {SECTIONS.map(([key, label]) => (
            <li key={key}>
              <button
                type="button"
                onClick={() => setSection(key)}
                aria-current={section === key ? "page" : undefined}
                className={`min-h-10 rounded-md px-3 py-1.5 text-sm ${section === key ? "bg-accent text-black" : "border border-border hover:bg-border/40"}`}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <p className="text-xs text-muted">
        Signed in on this device as {rt.meta.actor} ({roles.join(", ") || "no role"}). Every action
        is a signed event saved here first.
      </p>
      {selected && (
        <RecordPanel
          key={`${selected.type}:${selected.id}`}
          v={v}
          target={selected}
          onClose={() => setSelected(null)}
        />
      )}
      {section === "today" && <TodayView v={v} status={status} />}
      {section === "assets" && <AssetsView {...v} />}
      {section === "workorders" && <WorkOrdersView {...v} />}
      {section === "tasks" && <TasksView {...v} />}
      {section === "inspections" && <InspectionsView {...v} />}
      {section === "incidents" && <IncidentsView {...v} />}
      {section === "handovers" && <HandoversView {...v} />}
      {section === "calendar" && <CalendarView {...v} />}
      {section === "teams" && <TeamsView {...v} />}
    </div>
  );
}
