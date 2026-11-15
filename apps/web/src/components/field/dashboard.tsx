"use client";

import type { SyncStatus, TransportInfo } from "@ghostrelay/relaynet/browser";
import { Badge, Button, Card, Notice } from "@/components/ui";

export function Requirements({ info }: { info: TransportInfo }) {
  return (
    <span className="flex flex-wrap gap-1">
      {info.requiresInternet && <Badge tone="pending">Internet</Badge>}
      {info.requiresLan && <Badge tone="pending">LAN</Badge>}
      {info.requiresManualPairing && <Badge tone="pending">Manual pairing</Badge>}
      {info.optical && <Badge tone="pending">Optical</Badge>}
      {!info.requiresInternet && !info.requiresLan && !info.optical && (
        <Badge tone="active">No network</Badge>
      )}
    </span>
  );
}

const short = (dev: string) => `${dev.slice(0, 6)}…`;
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60
    ? `${String(s)} s ago`
    : s < 3600
      ? `${String(Math.round(s / 60))} min ago`
      : new Date(t).toLocaleString();
};

export function SyncDashboard({
  status,
  onClose,
}: {
  status: SyncStatus;
  onClose: (id: string) => void;
}) {
  const live = status.sessions.filter((s) => s.state !== "closed");
  const closed = status.sessions.filter((s) => s.state === "closed");
  return (
    <div className="flex flex-col gap-6" data-testid="sync-dashboard">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ["Events", status.self.events],
          ["Not yet shared", status.self.unsynced],
          ["Waiting for deps", status.self.pending],
          ["Quarantined", status.self.quarantined],
          ["Open conflicts", status.conflicts.length],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-border bg-panel p-3">
            <p className="text-xs text-muted">{label}</p>
            <p
              className="text-2xl font-semibold"
              data-testid={`metric-${String(label).toLowerCase().replace(/\s+/g, "-")}`}
            >
              {value}
            </p>
          </div>
        ))}
      </div>

      <Card title="Connections">
        {live.length === 0 && (
          <Notice>
            No live connections. Changes are kept locally and sync when a transport connects.
          </Notice>
        )}
        <ul className="flex flex-col divide-y divide-border" data-testid="sessions">
          {live.map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              data-testid="session"
            >
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={s.state === "in-sync" ? "active" : "pending"}>{s.state}</Badge>
                  <span className="font-medium">
                    {s.peer ? `${s.peer.actor} (${s.peer.roles.join(", ")})` : "handshaking…"}
                  </span>
                  <span className="text-xs text-muted">{s.transport.label}</span>
                  <Requirements info={s.transport} />
                </span>
                <span className="text-xs text-muted" data-testid="session-progress">
                  queued {s.queued} · in flight {s.inFlight} · sent {s.stats.eventsSent} · received{" "}
                  {s.stats.eventsReceived} · retries {s.stats.batchesRetried} · duplicates dropped{" "}
                  {s.stats.duplicatesDropped} · violations {s.stats.violations} ·{" "}
                  {Math.round((s.stats.bytesIn + s.stats.bytesOut) / 1024)} KiB
                </span>
                {s.lastError && <span className="text-xs text-warn">{s.lastError}</span>}
              </div>
              <Button variant="secondary" onClick={() => onClose(s.id)}>
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
        {closed.length > 0 && (
          <details className="mt-3 text-xs text-muted">
            <summary>Recently closed ({closed.length})</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {closed.map((s) => (
                <li key={s.id}>
                  {s.transport.label} · {s.peer?.actor ?? "unauthenticated"} · {s.closeReason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card title="Devices">
        {status.peers.length === 0 && <Notice>No peer has synced with this device yet.</Notice>}
        <ul className="flex flex-col divide-y divide-border" data-testid="peers">
          {status.peers.map((p) => (
            <li
              key={p.dev}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="flex items-center gap-2">
                <Badge tone={p.connected ? "active" : "expired"}>
                  {p.connected ? "connected" : "offline"}
                </Badge>
                <span>{p.actor}</span>
                <span className="font-mono text-xs text-muted">{short(p.dev)}</span>
                {p.quarantinedUntil && <Badge tone="revoked">quarantined</Badge>}
              </span>
              <span className="text-xs text-muted">
                {p.behind === 0
                  ? "has everything this device has"
                  : `${String(p.behind)} events behind`}{" "}
                · last seen {ago(p.lastSeen)} via {p.transport}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Transfers">
          {status.transfers.length === 0 && <Notice>No bundle or QR transfers yet.</Notice>}
          <ul className="flex flex-col gap-2 text-sm" data-testid="transfers">
            {status.transfers.map((t) => (
              <li key={t.id} className="flex flex-col gap-1">
                <span className="flex items-center gap-2">
                  <Badge
                    tone={
                      t.state === "done" ? "active" : t.state === "failed" ? "revoked" : "pending"
                    }
                  >
                    {t.state}
                  </Badge>
                  {t.kind} {t.direction} · {t.done}/{t.total}
                </span>
                <span className="text-xs text-muted">{t.detail}</span>
                <progress className="w-full" max={Math.max(1, t.total)} value={t.done} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Conflicts">
          {status.conflicts.length === 0 && <Notice>No open conflicts.</Notice>}
          <ul className="flex flex-col gap-2 text-sm" data-testid="conflicts">
            {status.conflicts.map((c) => (
              <li
                key={`${c.table}:${c.id}:${c.kind}`}
                className="rounded-md border border-warn/50 p-2"
              >
                <span className="font-medium">{c.kind}</span>{" "}
                <span className="font-mono text-xs">{c.id}</span>
                <p className="text-xs text-muted">{c.detail}</p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">
            Concurrent decisions are kept side by side (no last-write-wins). A later decision that
            has seen all of them resolves the conflict.
          </p>
        </Card>
      </div>
    </div>
  );
}
