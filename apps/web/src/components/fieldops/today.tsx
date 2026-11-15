"use client";

import {
  dashboard,
  dueInspections,
  fieldOpsConflicts,
  myWork,
  type Target,
} from "@ghostrelay/fieldops";
import type { SyncStatus } from "@ghostrelay/relaynet/browser";
import { Card } from "@/components/ui";
import { Empty, Pill, RecordLink, dayText, txt, type ViewProps } from "./common";
import { WorkOrderRow } from "./workorders";

function Metric({
  label,
  value,
  tone,
  testId,
}: {
  label: string;
  value: number;
  tone?: "bad" | "warn";
  testId: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-panel p-3" data-testid={testId}>
      <p className="text-xs text-muted">{label}</p>
      <p
        className={`text-2xl font-semibold ${value && tone === "bad" ? "text-bad" : value && tone === "warn" ? "text-warn" : ""}`}
      >
        {value}
      </p>
    </div>
  );
}

export function TodayView({ v, status }: { v: ViewProps; status: SyncStatus }) {
  const k = v.rt.kernel;
  const d = dashboard(k, v.today);
  const mine = myWork(k, v.rt.meta.actor, v.today);
  const conflicts = fieldOpsConflicts(k);
  const live = status.sessions.filter((s) => s.state !== "closed").length;
  const unsyncedRecords = [...v.unsynced.keys()].length;
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-label="Sync state"
        className={`rounded-lg border p-3 text-sm ${live ? "border-ok/50" : "border-warn/60"}`}
        data-testid="sync-banner"
      >
        {live ? (
          <p>Connected to {live} device(s). Changes sync as you work.</p>
        ) : (
          <p className="font-medium text-warn">
            Offline. Everything keeps working on this device; changes are signed and saved locally.
          </p>
        )}
        <p className="mt-1 text-xs" data-testid="unsynced-summary">
          {status.self.unsynced
            ? `${String(status.self.unsynced)} local change(s) on ${String(unsyncedRecords)} record(s) not yet confirmed by any other device.`
            : "All local changes are confirmed by at least one other device."}
        </p>
        <details className="mt-1 text-xs text-muted">
          <summary className="cursor-pointer">Limitations while offline</summary>
          <ul className="ml-4 list-disc">
            <li>
              Others see your changes only after a connection (WebRTC, edge node) or a bundle/QR
              transfer.
            </li>
            <li>
              Bundles and QR transfers carry records, not files: photos follow over a live
              connection.
            </li>
            <li>
              Concurrent decisions are never silently overwritten: they show as conflicts to
              resolve; safety fields take the most restrictive value meanwhile.
            </li>
            <li>
              Assignment limits for field users are checked on this device only; the ledger enforces
              roles.
            </li>
            <li>Device clocks are not trusted; times shown are advisory.</li>
          </ul>
        </details>
      </section>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Metric label="Open work orders" value={d.openWorkOrders} testId="m-open-wo" />
        <Metric label="Critical" value={d.criticalWorkOrders} tone="bad" testId="m-critical" />
        <Metric label="Overdue" value={d.overdueWorkOrders} tone="bad" testId="m-overdue" />
        <Metric
          label="Awaiting approval"
          value={d.awaitingApproval}
          tone="warn"
          testId="m-approval"
        />
        <Metric label="Open incidents" value={d.openIncidents} tone="bad" testId="m-incidents" />
        <Metric label="Inspections due" value={d.inspectionsDue} tone="warn" testId="m-due" />
        <Metric label="Open tasks" value={d.openTasks} testId="m-tasks" />
        <Metric
          label="Assets not operational"
          value={d.assetsDown}
          tone="warn"
          testId="m-assets-down"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="My work">
          <ul className="flex flex-col divide-y divide-border text-sm" data-testid="my-work">
            {mine.workOrders.map((w) => (
              <WorkOrderRow key={w.id} v={v} w={w} />
            ))}
            {mine.tasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                <RecordLink
                  target={{ type: "task", id: t.id }}
                  label={`Task: ${txt(t["title"])}`}
                  open={v.open}
                />
                <Pill value={txt(t["status"])} />
              </li>
            ))}
            {mine.handovers.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 py-2">
                <RecordLink
                  target={{ type: "handover", id: h.id }}
                  label={`Handover to read: ${dayText(h["shiftDay"])} ${txt(h["shift"])}`}
                  open={v.open}
                />
                <Pill value="due" label="acknowledge" />
              </li>
            ))}
            {!mine.workOrders.length && !mine.tasks.length && !mine.handovers.length && (
              <Empty>Nothing assigned to you{mine.teams.length ? " or your teams" : ""}.</Empty>
            )}
          </ul>
        </Card>
        <div className="flex flex-col gap-6">
          <Card title="Waiting for your approval">
            <ul className="flex flex-col divide-y divide-border text-sm" data-testid="approvals">
              {mine.approvals.map((w) => (
                <WorkOrderRow key={w.id} v={v} w={w} />
              ))}
              {!mine.approvals.length && <Empty>No completed work waiting for you.</Empty>}
            </ul>
          </Card>
          <Card title="Inspections due">
            <ul className="flex flex-col gap-1 text-sm">
              {dueInspections(k, v.today)
                .filter((x) => x.status !== "upcoming")
                .slice(0, 8)
                .map((x) => (
                  <li
                    key={`${x.templateId}/${x.assetId}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <RecordLink
                      target={
                        x.openInspectionId
                          ? { type: "inspection", id: x.openInspectionId }
                          : { type: "asset", id: x.assetId }
                      }
                      label={`${x.templateName}: ${x.assetName}`}
                      open={v.open}
                    />
                    <Pill value={x.status} />
                  </li>
                ))}
            </ul>
          </Card>
        </div>
      </div>
      <Card title={`Conflicts to resolve (${String(conflicts.length)})`}>
        <ul className="flex flex-col gap-1 text-sm" data-testid="fieldops-conflicts">
          {conflicts.map((c) => (
            <li
              key={`${c.target.type}:${c.target.id}:${c.kind}`}
              className="flex flex-wrap items-center gap-2"
            >
              <Pill value="conflict" label={c.kind} />
              {["asset", "workorder", "task", "inspection", "incident", "handover"].includes(
                c.target.type,
              ) ? (
                <RecordLink
                  target={c.target as Target}
                  label={`${c.target.type} ${c.target.id}`}
                  open={v.open}
                />
              ) : (
                <span>{`${c.target.type} ${c.target.id}`}</span>
              )}
              <span className="text-xs text-muted">{c.detail}</span>
            </li>
          ))}
          {!conflicts.length && <Empty>No conflicts.</Empty>}
        </ul>
      </Card>
    </div>
  );
}
