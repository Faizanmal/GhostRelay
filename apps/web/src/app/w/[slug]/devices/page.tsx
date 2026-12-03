"use client";

import { b64uDecode, shortAuthenticationString } from "@ghostrelay/trust";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText, Field, Notice, formatTime } from "@/components/ui";
import {
  deviceFetch,
  forgetDeviceKey,
  generateDeviceKey,
  loadDeviceKey,
  saveDeviceKey,
  signBytes,
  type StoredDeviceKey,
} from "@/lib/device-key";
import { errorMessage, hub, type Device, type Grant } from "@/lib/hub";
import { useSession } from "@/lib/session";
import { loadTrust, refreshTrust, verifyGrantOffline } from "@/lib/trust-cache";
import { useHub, useWorkspace } from "@/lib/workspace";

interface EnrollmentStart {
  enrollment_id: string;
  challenge: string;
  message: string;
  sas: string;
  expires_at: string;
}

interface Pending {
  key: StoredDeviceKey;
  start: EnrollmentStart;
  localSas: string;
}

function platformLabel(): string {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return (data?.platform ?? navigator.platform ?? "browser").slice(0, 60) || "browser";
}

const STORAGE_LABEL: Record<string, string> = {
  "webcrypto-nonextractable": "WebCrypto, non-extractable",
  software: "software key (weaker: readable by page scripts)",
  "os-keystore": "OS keystore",
  hardware: "hardware-backed",
};

export default function DevicesPage() {
  const { workspace, can } = useWorkspace();
  const { me } = useSession();
  const wsId = workspace.id;
  const [devices, devicesError, reloadDevices] = useHub<Device[]>(`/v1/workspaces/${wsId}/devices`);
  const [grants, grantsError, reloadGrants] = useHub<Grant[]>(`/v1/workspaces/${wsId}/grants`);
  const [local, setLocal] = useState<StoredDeviceKey | null | undefined>(undefined);
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState("This browser");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [trustInfo, setTrustInfo] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadDeviceKey(wsId).then(
      (key) => {
        if (!active) return;
        setLocal(key);
        const cached = loadTrust(wsId);
        if (cached) setTrustInfo(describeTrust(cached.revocations?.epoch, cached.refreshedAt));
      },
      (e: unknown) => {
        if (!active) return;
        setError(`Device key storage unavailable: ${errorMessage(e)}`);
        setLocal(null);
      },
    );
    return () => {
      active = false;
    };
  }, [wsId]);

  const thisDevice = devices?.find((d) => d.id === local?.deviceId) ?? null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const startEnrollment = () =>
    run(async () => {
      const key = await generateDeviceKey(wsId);
      const start = await hub<EnrollmentStart>(`/v1/workspaces/${wsId}/devices/enrollments`, {
        method: "POST",
        body: {
          public_key: key.publicKey,
          name,
          platform: platformLabel(),
          key_storage: key.storage,
        },
      });
      const localSas = shortAuthenticationString(
        b64uDecode(key.publicKey),
        b64uDecode(start.challenge),
      );
      setPending({ key, start, localSas });
    });

  const completeEnrollment = () =>
    run(async () => {
      if (!pending) return;
      const signature = await signBytes(pending.key, b64uDecode(pending.start.message));
      const done = await hub<{ device_id: string; status: string }>(
        `/v1/workspaces/${wsId}/devices/enrollments/${pending.start.enrollment_id}/complete`,
        { method: "POST", body: { signature } },
      );
      const stored = { ...pending.key, deviceId: done.device_id };
      await saveDeviceKey(stored);
      setLocal(stored);
      setPending(null);
      await reloadDevices();
    });

  const requestGrant = () =>
    run(async () => {
      if (!local) return;
      const grant = await deviceFetch<{ grant_id: string; token: string }>(
        local,
        "POST",
        "/v1/device/grants",
        {},
      );
      const stored = { ...local, grant: grant.token };
      await saveDeviceKey(stored);
      setLocal(stored);
      setResult({
        ok: true,
        text: `Grant ${grant.grant_id.slice(0, 8)} issued and stored on this browser.`,
      });
      await reloadGrants();
    });

  const refresh = () =>
    run(async () => {
      const cached = await refreshTrust(wsId);
      setTrustInfo(describeTrust(cached.revocations?.epoch, cached.refreshedAt));
    });

  function verifyOffline() {
    if (!local?.grant) return;
    try {
      const grant = verifyGrantOffline(wsId, local.grant, local.publicKey);
      setResult({
        ok: true,
        text: `VALID offline until ${new Date(grant.exp * 1000).toLocaleString()} · ${grant.caps.length} capabilities`,
      });
    } catch (e) {
      setResult({ ok: false, text: `REJECTED: ${errorMessage(e)}` });
    }
  }

  const act = (device: Device, action: "approve" | "suspend" | "reactivate" | "revoke") =>
    run(async () => {
      if (action === "revoke" && !window.confirm(`Revoke "${device.name}"? This cannot be undone.`))
        return;
      await hub(`/v1/workspaces/${wsId}/devices/${device.id}/actions`, {
        method: "POST",
        body: { action },
      });
      await Promise.all([reloadDevices(), reloadGrants()]);
    });

  const revokeGrant = (grant: Grant) =>
    run(async () => {
      await hub(`/v1/workspaces/${wsId}/grants/${grant.id}/revoke`, {
        method: "POST",
        body: { reason: "revoked in UI" },
      });
      await reloadGrants();
    });

  const forget = () =>
    run(async () => {
      if (
        !window.confirm("Delete this browser's device key? The device stays listed until revoked.")
      )
        return;
      await forgetDeviceKey(wsId);
      setLocal(null);
    });

  return (
    <div className="flex flex-col gap-6">
      <ErrorText message={error} />
      <Card title="This browser">
        {local === undefined ? (
          <p className="text-muted">Checking key storage…</p>
        ) : pending ? (
          <div className="flex flex-col gap-3" data-testid="enrollment-sas">
            <p className="text-sm">
              Compare the code computed by this browser with the code from the hub. They must match.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted">This browser</p>
                <p className="font-mono text-2xl tracking-widest" data-testid="sas-local">
                  {pending.localSas}
                </p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted">Hub</p>
                <p className="font-mono text-2xl tracking-widest" data-testid="sas-hub">
                  {pending.start.sas}
                </p>
              </div>
            </div>
            {pending.localSas !== pending.start.sas ? (
              <p role="alert" className="text-sm text-bad">
                Codes differ. Do not continue: the key may have been substituted in transit.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void completeEnrollment()} disabled={busy}>
                  Codes match, finish enrollment
                </Button>
                <Button variant="secondary" onClick={() => setPending(null)}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        ) : !local ? (
          <div className="flex flex-col gap-3">
            <Notice>
              This browser is not enrolled. Enrollment creates an Ed25519 key on this device. With
              WebCrypto support the private key is non-extractable; otherwise a software key is used
              and labeled as such.
            </Notice>
            {can("devices:enroll") ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Field
                    label="Device name"
                    value={name}
                    maxLength={80}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <Button onClick={() => void startEnrollment()} disabled={busy || !name.trim()}>
                  Enroll this browser
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted">Your role cannot enroll devices.</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Status</dt>
                <dd data-testid="this-device-status">
                  {thisDevice ? <Badge>{thisDevice.status}</Badge> : "unknown"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Key storage</dt>
                <dd>{STORAGE_LABEL[local.storage] ?? local.storage}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Public key</dt>
                <dd className="break-all font-mono text-xs">{local.publicKey}</dd>
              </div>
            </dl>
            {thisDevice?.status === "pending" && (
              <Notice>Waiting for an administrator to approve this device.</Notice>
            )}
            <div className="flex flex-col gap-3 rounded-md border border-border p-3">
              <h3 className="text-sm font-medium">Offline authorization</h3>
              <p className="text-xs text-muted">
                A grant is signed by the workspace key and lets peers verify this device without the
                hub. It is accepted until it expires unless the verifier has a newer revocation list
                (see docs/security/offline-authorization.md).
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => void requestGrant()}
                  disabled={busy || thisDevice?.status !== "trusted"}
                >
                  Request offline grant
                </Button>
                <Button variant="secondary" onClick={() => void refresh()} disabled={busy}>
                  Refresh keys and revocations
                </Button>
                <Button variant="secondary" onClick={verifyOffline} disabled={busy || !local.grant}>
                  Verify grant offline
                </Button>
              </div>
              <p className="text-xs text-muted" data-testid="trust-info">
                {trustInfo ?? "No cached trust data yet."}
              </p>
              {result && (
                <p
                  data-testid="grant-result"
                  className={`text-sm ${result.ok ? "text-ok" : "text-bad"}`}
                >
                  {result.text}
                </p>
              )}
            </div>
            <div>
              <Button variant="secondary" onClick={() => void forget()}>
                Forget key on this browser
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card title="Devices">
        <ErrorText message={devicesError} />
        {devices?.length === 0 && <Notice>No devices enrolled.</Notice>}
        <ul className="flex flex-col divide-y divide-border" data-testid="device-list">
          {devices?.map((d) => (
            <li
              key={d.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{d.name}</span>
                  <Badge>{d.status}</Badge>
                  {d.id === local?.deviceId && (
                    <span className="text-xs text-accent-fg">this browser</span>
                  )}
                </span>
                <span className="text-xs text-muted">
                  {d.owner_name} · {d.platform} · {STORAGE_LABEL[d.key_storage] ?? d.key_storage}
                </span>
                <span className="text-xs text-muted">
                  Enrolled {formatTime(d.enrolled_at)} · last seen {formatTime(d.last_seen_at)}
                  {d.sas && d.status === "pending" ? ` · code ${d.sas}` : ""}
                  {d.revoked_reason ? ` · ${d.revoked_reason}` : ""}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {d.status === "pending" && can("devices:approve") && (
                  <Button onClick={() => void act(d, "approve")} disabled={busy}>
                    Approve
                  </Button>
                )}
                {d.status === "trusted" && can("devices:manage") && (
                  <Button
                    variant="secondary"
                    onClick={() => void act(d, "suspend")}
                    disabled={busy}
                  >
                    Suspend
                  </Button>
                )}
                {d.status === "suspended" && can("devices:manage") && (
                  <Button
                    variant="secondary"
                    onClick={() => void act(d, "reactivate")}
                    disabled={busy}
                  >
                    Reactivate
                  </Button>
                )}
                {d.status !== "revoked" && (can("devices:manage") || d.user_id === me?.user.id) && (
                  <Button variant="danger" onClick={() => void act(d, "revoke")} disabled={busy}>
                    Revoke
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Offline grants">
        <ErrorText message={grantsError} />
        {grants?.length === 0 && <Notice>No grants issued.</Notice>}
        <ul className="flex flex-col divide-y divide-border">
          {grants?.map((g) => (
            <li
              key={g.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">{g.id.slice(0, 8)}</span>
                  <Badge tone={g.state === "active" ? "active" : g.state}>{g.state}</Badge>
                  <span className="text-sm">{g.device_name}</span>
                </span>
                <span className="text-xs text-muted">
                  Issued {formatTime(g.issued_at)} · expires {formatTime(g.expires_at)} ·{" "}
                  {g.capabilities.length} capabilities
                  {g.revoked_reason ? ` · ${g.revoked_reason}` : ""}
                </span>
              </div>
              {g.state === "active" && (
                <Button variant="danger" onClick={() => void revokeGrant(g)} disabled={busy}>
                  Revoke grant
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function describeTrust(epoch: number | undefined, refreshedAt: number): string {
  return `Cached revocation list epoch ${epoch ?? "none"}, refreshed ${new Date(refreshedAt).toLocaleString()}.`;
}
