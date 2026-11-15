"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { SyncStatus } from "@ghostrelay/relaynet/browser";
import { SyncDashboard } from "@/components/field/dashboard";
import { QrCanvas } from "@/components/field/qr";
import { BundlePanel, WebRtcPanel, WebSocketPanel } from "@/components/field/transports";
import { FieldOpsApp } from "@/components/fieldops/app";
import { Badge, Button, Card, ErrorText, Notice, Select } from "@/components/ui";
import { admitAndInvite, listWorkspaces, openRuntime, type Runtime } from "@/lib/field/runtime";

type Tab = "ops" | "sync" | "transports" | "members";

function useRuntime(ws: string): { rt: Runtime | null; error: string | null } {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const meta = listWorkspaces().find((w) => w.ws === ws);
    const opened = meta
      ? openRuntime(meta)
      : Promise.reject(new Error("This workspace is not on this device."));
    opened.then(setRt, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [ws]);
  return { rt, error };
}

function useLive(rt: Runtime | null): { status: SyncStatus | null; tick: number } {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!rt) return undefined;
    const update = () => {
      setStatus(rt.node.status());
      setTick((t) => t + 1);
    };
    update();
    const un1 = rt.node.subscribe(update);
    const un2 = rt.kernel.subscribe(update);
    const timer = setInterval(update, 1000);
    return () => {
      un1();
      un2();
      clearInterval(timer);
    };
  }, [rt]);
  return { status, tick };
}

function Members({ rt }: { rt: Runtime }) {
  const [pairing, setPairing] = useState("");
  const [role, setRole] = useState("field");
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const devices = rt.kernel.rows("rm_devices");
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Admit a device">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span>Pairing code from the new device</span>
            <textarea
              className="min-h-16 rounded-md border border-border bg-background p-2 font-mono text-xs"
              value={pairing}
              onChange={(e) => setPairing(e.target.value)}
              data-testid="admit-code"
            />
          </label>
          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            data-testid="admit-role"
          >
            {["operator", "field", "viewer", "admin"].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <ErrorText message={error} />
          <Button
            disabled={!pairing.trim()}
            onClick={() => {
              setError(null);
              setInvite(null); // never leave a previous device's invite on screen
              admitAndInvite(rt, pairing, role).then(
                (r) => {
                  setInvite(r.invite);
                  setPairing("");
                },
                (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
              );
            }}
          >
            Admit and create invite
          </Button>
          {invite && (
            <div className="flex flex-col gap-2 rounded-md border border-border p-3">
              <p className="text-sm">
                Give this invite to the new device. It contains the workspace history, encrypted,
                and its key.
              </p>
              <code className="max-h-32 overflow-auto break-all text-xs" data-testid="invite-text">
                {invite}
              </code>
              {invite.length < 2900 ? (
                <QrCanvas text={invite} />
              ) : (
                <p className="text-xs text-muted">
                  Too large for one QR code; send it as text, or use Bundles and QR (animated) after
                  joining.
                </p>
              )}
            </div>
          )}
          <Notice>
            Admission is an owner/admin decision recorded as a signed event. Removed devices stop
            syncing with every replica that has seen the removal.
          </Notice>
        </div>
      </Card>
      <Card title="Devices in this workspace">
        <ul className="flex flex-col divide-y divide-border text-sm">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                {String(d["label"])}{" "}
                <span className="text-xs text-muted">({(d["roles"] as string[]).join(", ")})</span>
              </span>
              <span className="flex items-center gap-2">
                <Badge tone={d["state"] === "removed" ? "revoked" : "active"}>
                  {String(d["state"])}
                </Badge>
                {d["state"] !== "removed" && (
                  <button
                    type="button"
                    className="text-xs text-bad hover:underline"
                    onClick={() =>
                      void rt.kernel
                        .append({
                          type: "workspace.device.removed",
                          aggregate: { type: "workspace", id: rt.meta.ws },
                          payload: { device: d.id, reason: "removed in field UI" },
                        })
                        .catch((e: unknown) => setError(String(e)))
                    }
                  >
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export default function FieldWorkspace() {
  const { ws } = useParams<{ ws: string }>();
  const { rt, error } = useRuntime(ws);
  const { status, tick } = useLive(rt);
  const [tab, setTab] = useState<Tab>("ops");
  if (error) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <Notice>{error}</Notice>
        <Link className="text-accent hover:underline" href="/field">
          Back
        </Link>
      </main>
    );
  }
  if (!rt || !status) return <p className="px-4 py-8 text-muted">Opening local ledger…</p>;
  const tabs: [Tab, string][] = [
    ["ops", "Operations"],
    ["sync", "Sync status"],
    ["transports", "Transports"],
    ["members", "Members"],
  ];
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">
            <Link href="/field" className="hover:underline">
              Field node
            </Link>{" "}
            · offline-first
          </p>
          <h1 className="text-2xl font-semibold" data-testid="field-ws-name">
            {rt.meta.name}
          </h1>
          <p className="text-xs text-muted">
            {rt.meta.actor} · device{" "}
            <span
              className="font-mono"
              title={rt.signer.deviceId}
              data-device-id={rt.signer.deviceId}
              data-testid="device-id"
            >
              {rt.signer.deviceId.slice(0, 10)}…
            </span>{" "}
            · key {rt.keyStorage}
          </p>
        </div>
        <span className="flex items-center gap-2 text-sm" data-testid="connection-summary">
          <Badge tone={status.sessions.some((s) => s.state !== "closed") ? "active" : "expired"}>
            {status.sessions.filter((s) => s.state !== "closed").length} live connections
          </Badge>
          {status.self.unsynced > 0 && (
            <Badge tone="pending">{status.self.unsynced} local changes</Badge>
          )}
        </span>
      </header>
      <nav aria-label="Field node" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex min-w-max gap-1 border-b border-border">
          {tabs.map(([key, label]) => (
            <li key={key}>
              <button
                type="button"
                onClick={() => setTab(key)}
                aria-current={tab === key ? "page" : undefined}
                className={`px-3 py-2 text-sm ${tab === key ? "border-b-2 border-accent" : "text-muted hover:text-foreground"}`}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {/* Stays mounted on other tabs so the open record and filters survive tab switches. */}
      <div hidden={tab !== "ops"}>
        <FieldOpsApp rt={rt} status={status} tick={tick} />
      </div>
      {tab === "sync" && (
        <SyncDashboard
          status={status}
          onClose={(id) =>
            rt.node
              .sessions()
              .find((s) => s.id === id)
              ?.close("closed from dashboard")
          }
        />
      )}
      {tab === "transports" && (
        <div className="flex flex-col gap-6">
          <WebRtcPanel rt={rt} />
          <BundlePanel rt={rt} />
          <WebSocketPanel rt={rt} />
        </div>
      )}
      {tab === "members" && <Members rt={rt} />}
    </main>
  );
}
