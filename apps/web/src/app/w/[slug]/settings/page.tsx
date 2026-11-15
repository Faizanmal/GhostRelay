"use client";

import { useState, type FormEvent } from "react";
import { Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import { errorMessage, hub, type WorkspaceKey } from "@/lib/hub";
import { useHub, useWorkspace } from "@/lib/workspace";

export default function SettingsPage() {
  const { workspace, can, reload } = useWorkspace();
  const manage = can("workspace:manage");
  const [name, setName] = useState(workspace.name);
  const [ttlHours, setTtlHours] = useState(String(workspace.offline_grant_ttl_seconds / 3600));
  const [keys, keysError, reloadKeys] = useHub<WorkspaceKey[]>(
    `/v1/workspaces/${workspace.id}/keys`,
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    try {
      await hub(`/v1/workspaces/${workspace.id}`, {
        method: "PATCH",
        body: { name, offline_grant_ttl_seconds: Math.round(Number(ttlHours) * 3600) },
      });
      await reload();
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function rotate() {
    if (
      !window.confirm(
        "Rotate the workspace signing key? Existing grants stay verifiable with the previous key.",
      )
    )
      return;
    setError(null);
    try {
      await hub(`/v1/workspaces/${workspace.id}/keys/rotate`, { method: "POST" });
      await reloadKeys();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Workspace">
        {manage ? (
          <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3">
            <Field
              label="Name"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Field
              label="Offline grant lifetime (hours)"
              type="number"
              min={300 / 3600}
              max={168}
              step="any"
              required
              value={ttlHours}
              onChange={(e) => setTtlHours(e.target.value)}
              hint="5 minutes to 7 days. During a network partition a revoked device keeps working on uninformed peers until its grant expires."
            />
            <ErrorText message={error} />
            {saved && <p className="text-sm text-ok">Saved.</p>}
            <div>
              <Button type="submit">Save</Button>
            </div>
          </form>
        ) : (
          <Notice>Only owners can change workspace settings.</Notice>
        )}
        <dl className="mt-4 grid gap-2 text-sm">
          <div>
            <dt className="text-xs text-muted">Workspace ID</dt>
            <dd className="break-all font-mono text-xs">{workspace.id}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Revocation epoch</dt>
            <dd>{workspace.revocation_epoch}</dd>
          </div>
        </dl>
      </Card>
      <Card
        title="Signing keys"
        actions={
          manage ? (
            <Button variant="secondary" onClick={() => void rotate()}>
              Rotate key
            </Button>
          ) : undefined
        }
      >
        <ErrorText message={keysError} />
        <p className="mb-3 text-xs text-muted">
          Ed25519 public keys used to verify grants, revocation lists and audit signatures.
        </p>
        <ul className="flex flex-col gap-2">
          {keys?.map((k) => (
            <li key={k.kid} className="rounded-md border border-border p-2">
              <p className="font-mono text-xs text-muted">kid {k.kid}</p>
              <p className="break-all font-mono text-xs">{k.public_key}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
