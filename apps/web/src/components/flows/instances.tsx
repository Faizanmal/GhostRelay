"use client";

/** Instance list, step inspector, approvals and dead-letter resolution (R7, R8). */
import { useState } from "react";
import {
  decideApproval,
  resolveDeadLetter,
  cancelInstance,
  stepsOf,
  type Step,
} from "@ghostrelay/flowengine";
import type { Row } from "@ghostrelay/kernel/core";
import { Badge, Button, ErrorText } from "@/components/ui";
import type { FlowApp } from "@/lib/flows/runtime";

export const STATUS_TONE: Record<string, string> = {
  running: "active",
  waiting: "pending",
  waiting_approval: "pending",
  deferred: "pending",
  dead_letter: "revoked",
  completed: "accepted",
  failed: "revoked",
  cancelled: "expired",
};

const time = (t: number | null | undefined) => (t ? new Date(t).toLocaleTimeString() : "—");

function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-40 overflow-auto rounded bg-background p-2 text-[11px] leading-snug">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function InstanceList({
  rows,
  selected,
  onSelect,
}: {
  rows: Row[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (!rows.length) return <p className="text-xs text-muted">No runs yet.</p>;
  return (
    <ul className="flex flex-col divide-y divide-border text-xs" data-testid="instance-list">
      {rows.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onSelect(r.id)}
            className={`flex w-full items-center justify-between gap-2 py-1.5 text-left hover:text-accent-fg ${selected === r.id ? "text-accent-fg" : ""}`}
          >
            <span className="flex flex-col">
              <span className="font-mono">{r.id.slice(0, 16)}</span>
              <span className="text-muted">
                v{String(r["version"])} · {String(r["triggerKind"])} ·{" "}
                {time(Number(r["startedAt"]))}
              </span>
            </span>
            <Badge tone={STATUS_TONE[String(r["status"])]}>
              {String(r["status"]).replace("_", " ")}
            </Badge>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function InstanceDetail({
  app,
  row,
  canDecide,
  onSelectNode,
}: {
  app: FlowApp;
  row: Row;
  canDecide: boolean;
  onSelectNode: (id: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const steps = stepsOf(row);
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const ctx = app.ctx();
  const status = String(row["status"]);
  const risk = (row["duplicateRisk"] as string[] | undefined) ?? [];
  return (
    <div className="flex flex-col gap-3 text-xs" data-testid="instance-detail">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[status]}>{status.replace("_", " ")}</Badge>
        <span className="text-muted">
          owner {String(row["owner"]).slice(0, 8)}… · epoch {String(row["epoch"])} ·{" "}
          {String(row["stepsRun"])} steps
        </span>
        {!["completed", "failed", "cancelled"].includes(status) && (
          <button
            type="button"
            className="text-bad hover:underline"
            onClick={() => run(() => cancelInstance(ctx, row.id, "cancelled in FlowEngine"))}
            disabled={!canDecide}
          >
            cancel
          </button>
        )}
      </div>
      {String(row["endReason"] ?? "") && <p className="text-muted">{String(row["endReason"])}</p>}
      {risk.length > 0 && (
        <p className="text-warn" role="alert">
          Duplicate risk: {risk.join("; ")}. An external effect may have happened twice; check the
          target system.
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-muted">Trigger data</summary>
        <Json value={(row["scope"] as { trigger?: unknown } | null)?.trigger ?? null} />
      </details>
      <ol className="flex flex-col gap-1" data-testid="step-list">
        {steps.map((s: Step) => (
          <li
            key={s.key}
            className="rounded border border-border p-2"
            data-testid={`step-${s.nodeId}`}
            data-state={s.state}
          >
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 text-left"
              onClick={() => {
                setOpen(open === s.key ? null : s.key);
                onSelectNode(s.nodeId);
              }}
            >
              <span>
                <strong>{s.nodeId}</strong> {s.port && s.port !== "next" ? `→ ${s.port}` : ""}
              </span>
              <span className="text-muted">
                {s.state}
                {s.attempts > 0
                  ? ` · ${String(s.attempts)} attempt${s.attempts > 1 ? "s" : ""}`
                  : ""}{" "}
                · {time(s.lastAt)}
              </span>
            </button>
            {s.state === "deferred" && s.deferReason?.endsWith("unavailable") && (
              <p className="mt-1 text-warn">
                Queued: {s.deferReason.replace("-", " ")}. It runs when the service is reachable.
              </p>
            )}
            {s.state === "approval" && s.approval && (
              <div
                className="mt-2 flex flex-col gap-2 rounded border border-amber-400/60 p-2"
                data-testid="approval-request"
              >
                <p className="font-medium">{s.approval.prompt}</p>
                <p className="text-muted">
                  Approving binds exactly these inputs (params hash{" "}
                  {s.approval.paramsHash.slice(0, 12)}…). Expires {time(s.approval.expiresAt)}.
                </p>
                <Json value={s.approval.preview} />
                <input
                  className="rounded border border-border bg-background px-2 py-1"
                  placeholder="Note (optional)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    disabled={!canDecide}
                    onClick={() => run(() => decideApproval(ctx, row.id, s.key, "approve", note))}
                    data-testid="approve"
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canDecide}
                    onClick={() => run(() => decideApproval(ctx, row.id, s.key, "reject", note))}
                    data-testid="reject"
                  >
                    Reject
                  </Button>
                </div>
                {!canDecide && (
                  <p className="text-muted">Only owners, admins and operators can decide.</p>
                )}
              </div>
            )}
            {s.approval?.decision && (
              <p className="mt-1 text-muted">
                {s.approval.decision} by {s.approval.decidedBy}
                {s.approval.note ? `: ${s.approval.note}` : ""}
                {s.approval.conflict ? " (concurrent decisions; deny overrides)" : ""}
              </p>
            )}
            {s.state === "dead" && (
              <div
                className="mt-2 flex flex-col gap-2 rounded border border-bad/60 p-2"
                data-testid="dead-letter"
              >
                <p className="text-bad">
                  Dead letter ({s.deadReason}): {s.error}
                </p>
                {s.deadReason === "ambiguous" && (
                  <p className="text-muted">
                    The effect may have happened. Check the target before retrying.
                  </p>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    disabled={!canDecide}
                    onClick={() => run(() => resolveDeadLetter(ctx, row.id, s.key, "retry"))}
                    data-testid="dl-retry"
                  >
                    Retry
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canDecide}
                    onClick={() => run(() => resolveDeadLetter(ctx, row.id, s.key, "skip"))}
                  >
                    Skip
                  </Button>
                  <Button
                    variant="danger"
                    disabled={!canDecide}
                    onClick={() => run(() => resolveDeadLetter(ctx, row.id, s.key, "abort"))}
                  >
                    Abort run
                  </Button>
                </div>
              </div>
            )}
            {open === s.key && (
              <div className="mt-2 grid gap-2">
                <div>
                  <p className="text-muted">Input</p>
                  <Json value={s.input} />
                </div>
                <div>
                  <p className="text-muted">Output</p>
                  <Json value={s.output} />
                </div>
                {s.error && <p className="text-bad">Last error: {s.error}</p>}
                <div>
                  <p className="text-muted">History (signed ledger events)</p>
                  <ul>
                    {s.log.map((l, i) => (
                      <li key={i}>
                        {time(l.at)} {l.type}
                        {l.attempt ? ` #${String(l.attempt)}` : ""} by {l.by} {l.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
      <ErrorText message={error} />
    </div>
  );
}
