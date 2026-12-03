"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import { foundWorkspace, listWorkspaces, type LocalWorkspace } from "@/lib/field/runtime";

export default function TwinHome() {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<LocalWorkspace[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setWorkspaces(listWorkspaces()));
  }, []);
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    foundWorkspace(String(f.get("name")), String(f.get("person")))
      .then((meta) => router.push(`/twin/${meta.ws}`))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">TwinForge · digital twins</p>
        <h1 className="text-2xl font-semibold">Digital twins</h1>
        <p className="text-sm text-muted">
          A twin lives in a local offline workspace: its structure, alerts and approvals are signed
          ledger events that sync with RelayNet like the rest of FieldOps. Telemetry is stored
          locally.
        </p>
      </header>
      <Notice>
        Telemetry in this release is SIMULATED (deterministic simulator, optionally over MQTT). No
        physical equipment is connected.
      </Notice>
      <ErrorText message={error} />
      {workspaces.length > 0 && (
        <Card title="Workspaces on this device">
          <ul className="flex flex-col divide-y divide-border">
            {workspaces.map((w) => (
              <li key={w.ws}>
                <Link className="flex flex-col py-3 hover:text-accent-fg" href={`/twin/${w.ws}`}>
                  <span className="font-medium">{w.name}</span>
                  <span className="text-xs text-muted">
                    as {w.actor} · {w.ws}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="New workspace for a twin">
        <form onSubmit={create} className="flex flex-col gap-3 sm:max-w-md">
          <Field
            label="Workspace name"
            name="name"
            required
            maxLength={120}
            defaultValue="North Harbor DC"
          />
          <Field label="Your name" name="person" required maxLength={60} />
          <Button type="submit" disabled={busy} data-testid="twin-create">
            Create workspace
          </Button>
        </form>
      </Card>
    </main>
  );
}
