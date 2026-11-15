"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { SyncStatus } from "@ghostrelay/relaynet/browser";
import { SyncDashboard } from "@/components/field/dashboard";
import { QrCanvas } from "@/components/field/qr";
import { BundlePanel, WebRtcPanel, WebSocketPanel } from "@/components/field/transports";
import { Badge, Button, Card, ErrorText, Field, Notice, Select } from "@/components/ui";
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

function Operations({ rt }: { rt: Runtime }) {
  const [error, setError] = useState<string | null>(null);
  const roles = rt.kernel.memberRoles(rt.signer.deviceId, rt.meta.actor);
  const act = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const submit = (
    e: FormEvent<HTMLFormElement>,
    build: (f: FormData) => Parameters<Runtime["kernel"]["append"]>[0],
  ) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    act(async () => {
      await rt.kernel.append(build(f));
      form.reset();
    });
  };
  const id = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
  const tasks = rt.kernel.rows("rm_tasks");
  const incidents = rt.kernel.rows("rm_incidents");
  const assets = rt.kernel.rows("rm_assets");
  return (
    <div className="flex flex-col gap-6">
      <p className="text-xs text-muted">
        Your roles here: {[...roles].join(", ") || "none"}. Every action is a signed event, saved
        locally first.
      </p>
      <ErrorText message={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Tasks">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) =>
              submit(e, (f) => ({
                type: "task.created",
                aggregate: { type: "task", id: id("task") },
                payload: {
                  title: String(f.get("title")),
                  siteId: "site-main",
                  assetId: null,
                  priority: "normal",
                },
              }))
            }
          >
            <Field
              label="New task"
              name="title"
              required
              maxLength={200}
              data-testid="task-title"
            />
            <Button type="submit">Create task</Button>
          </form>
          <ul className="mt-3 flex flex-col gap-1 text-sm" data-testid="task-list">
            {tasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2">
                <span>{String(t["title"])}</span>
                <Badge>{String(t["status"])}</Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Incidents">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) =>
              submit(e, (f) => ({
                type: "incident.declared",
                aggregate: { type: "incident", id: id("inc") },
                payload: {
                  title: String(f.get("title")),
                  severity: Number(f.get("severity")),
                  assetId: null,
                },
              }))
            }
          >
            <Field
              label="Declare incident"
              name="title"
              required
              maxLength={200}
              data-testid="incident-title"
            />
            <Select label="Severity" name="severity" defaultValue="3">
              {[1, 2, 3, 4, 5].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Button type="submit">Declare</Button>
          </form>
          <ul className="mt-3 flex flex-col gap-1 text-sm" data-testid="incident-list">
            {incidents.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span>{String(i["title"])}</span>
                <Badge tone={i["severityConflict"] ? "pending" : undefined}>
                  sev {String(i["severity"])}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Assets">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) =>
              submit(e, (f) => ({
                type: "asset.registered",
                aggregate: { type: "asset", id: id("asset") },
                payload: { name: String(f.get("name")), kind: "equipment", siteId: "site-main" },
              }))
            }
          >
            <Field
              label="Register asset"
              name="name"
              required
              maxLength={120}
              data-testid="asset-name"
            />
            <Button type="submit">Register</Button>
          </form>
          <ul className="mt-3 flex flex-col gap-2 text-sm" data-testid="asset-list">
            {assets.map((a) => (
              <li
                key={a.id}
                className="flex flex-col gap-1"
                data-testid={`asset-${String(a["name"])}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span>{String(a["name"])}</span>
                  <Badge
                    tone={
                      a["status"] === "out_of_service"
                        ? "revoked"
                        : a["status"] === "degraded"
                          ? "pending"
                          : "active"
                    }
                  >
                    {String(a["status"])}
                  </Badge>
                </span>
                <span className="flex flex-wrap gap-1">
                  {(["operational", "degraded", "out_of_service"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="rounded border border-border px-2 py-0.5 text-xs hover:bg-border/40"
                      onClick={() =>
                        act(() =>
                          rt.kernel.append({
                            type: "asset.status.set",
                            aggregate: { type: "asset", id: a.id },
                            payload: { status: s, reason: "field check" },
                          }),
                        )
                      }
                    >
                      {s.replace(/_/g, " ")}
                    </button>
                  ))}
                </span>
                {a["statusConflict"] === true && (
                  <span className="text-xs text-warn">
                    Conflicting status decisions: treated as the most restrictive.
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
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
  const { status } = useLive(rt);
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
      {tab === "ops" && <Operations rt={rt} />}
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
