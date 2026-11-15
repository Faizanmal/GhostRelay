"use client";

import { useState } from "react";
import { Badge, Button, Card, ErrorText, Notice, formatTime } from "@/components/ui";
import { errorMessage, hub } from "@/lib/hub";
import { useHub, useWorkspace } from "@/lib/workspace";

interface AuditEvent {
  seq: number;
  action: string;
  outcome: string;
  actor_name: string | null;
  actor_device_id: string | null;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
  hash: string;
  signed: boolean;
}

interface AuditReport {
  ok: boolean;
  events: number;
  head_seq: number | null;
  problems: string[];
}

export default function AuditPage() {
  const { workspace, can } = useWorkspace();
  const [before, setBefore] = useState<number | null>(null);
  const path = can("audit:read")
    ? `/v1/workspaces/${workspace.id}/audit?limit=50${before ? `&before=${before}` : ""}`
    : null;
  const [events, eventsError] = useHub<AuditEvent[]>(path);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    setError(null);
    try {
      setReport(await hub<AuditReport>(`/v1/workspaces/${workspace.id}/audit/verify`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!can("audit:read")) return <Notice>Your role cannot read the audit history.</Notice>;
  const last = events?.at(-1);
  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Audit chain"
        actions={
          <Button variant="secondary" onClick={() => void verify()}>
            Verify chain
          </Button>
        }
      >
        <p className="text-sm text-muted">
          Each event is hash-chained to the previous one and signed with the workspace key.
          Verification recomputes every hash and signature on the hub.
        </p>
        <ErrorText message={error} />
        {report && (
          <p
            data-testid="audit-report"
            className={`mt-2 text-sm ${report.ok ? "text-ok" : "text-bad"}`}
          >
            {report.ok
              ? `Chain intact: ${report.events} events, head #${report.head_seq ?? "—"}.`
              : `Chain broken: ${report.problems.join("; ")}`}
          </p>
        )}
      </Card>
      <Card title="Events">
        <ErrorText message={eventsError} />
        <ul className="flex flex-col divide-y divide-border text-sm">
          {events?.map((e) => (
            <li
              key={e.seq}
              className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">#{e.seq}</span>
                <span className="font-medium">{e.action}</span>
                <Badge tone={e.outcome === "success" ? "active" : "denied"}>{e.outcome}</Badge>
                {!e.signed && <span className="text-xs text-warn">unsigned</span>}
              </span>
              <span className="text-xs text-muted">
                {e.actor_name ??
                  (e.actor_device_id ? `device ${e.actor_device_id.slice(0, 8)}` : "system")}{" "}
                · {formatTime(e.created_at)}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex gap-2">
          {before && (
            <Button variant="secondary" onClick={() => setBefore(null)}>
              Newest
            </Button>
          )}
          {events && events.length === 50 && last && (
            <Button variant="secondary" onClick={() => setBefore(last.seq)}>
              Older
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
