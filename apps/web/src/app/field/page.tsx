"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { QrCanvas } from "@/components/field/qr";
import { Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import {
  foundWorkspace,
  joinFromInvite,
  listWorkspaces,
  pairingCode,
  type LocalWorkspace,
} from "@/lib/field/runtime";

export default function FieldHome() {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<LocalWorkspace[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState("");
  const [pair, setPair] = useState<string | null>(null);
  const [invite, setInvite] = useState("");

  useEffect(() => {
    // localStorage is only available after hydration.
    void Promise.resolve().then(() => setWorkspaces(listWorkspaces()));
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const found = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run(async () => {
      const meta = await foundWorkspace(String(f.get("name")), String(f.get("person")));
      router.push(`/field/${meta.ws}`);
    });
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">Field node · works offline</p>
        <h1 className="text-2xl font-semibold">Offline workspaces</h1>
        <p className="text-sm text-muted">
          Data lives in this browser (IndexedDB) and syncs peer to peer with RelayNet: edge node,
          cloud relay, direct WebRTC, QR codes or encrypted files. No hub account is needed.
        </p>
      </header>
      <ErrorText message={error} />
      {workspaces.length > 0 && (
        <Card title="On this device">
          <ul className="flex flex-col divide-y divide-border">
            {workspaces.map((w) => (
              <li key={w.ws}>
                <Link className="flex flex-col py-3 hover:text-accent-fg" href={`/field/${w.ws}`}>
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
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Start a workspace">
          <form onSubmit={found} className="flex flex-col gap-3">
            <Field label="Workspace name" name="name" required maxLength={120} />
            <Field label="Your name" name="person" required maxLength={60} />
            <Button type="submit" disabled={busy}>
              Create offline workspace
            </Button>
            <p className="text-xs text-muted">
              This browser becomes the workspace&apos;s trust anchor (owner).
            </p>
          </form>
        </Card>
        <Card title="Join a workspace">
          <div className="flex flex-col gap-3">
            <Field
              label="Your name"
              value={person}
              maxLength={60}
              onChange={(e) => setPerson(e.target.value)}
            />
            <Button
              variant="secondary"
              disabled={!person.trim()}
              onClick={() => void run(async () => setPair((await pairingCode(person)).code))}
            >
              Show my pairing code
            </Button>
            {pair && (
              <div className="flex flex-col gap-2 rounded-md border border-border p-3">
                <p className="text-sm">
                  Give this code to a workspace admin (copy it or let them scan it). They return an
                  invite.
                </p>
                <code className="break-all text-xs" data-testid="pairing-code">
                  {pair}
                </code>
                <QrCanvas text={pair} />
              </div>
            )}
            <label className="flex flex-col gap-1 text-sm">
              <span>Invite code</span>
              <textarea
                className="min-h-24 rounded-md border border-border bg-background p-2 font-mono text-xs"
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
                data-testid="invite-input"
              />
            </label>
            <Button
              disabled={busy || !invite.trim() || !person.trim()}
              onClick={() =>
                void run(async () => {
                  const meta = await joinFromInvite({ invite }, person);
                  router.push(`/field/${meta.ws}`);
                })
              }
            >
              Join with invite
            </Button>
            <Notice>
              Trust on first use: the invite tells this device who the workspace&apos;s anchors are.
              Accept invites only from people you know.
            </Notice>
          </div>
        </Card>
      </div>
    </main>
  );
}
