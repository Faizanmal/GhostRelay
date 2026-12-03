"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Notice } from "@/components/ui";
import { listWorkspaces, type LocalWorkspace } from "@/lib/field/runtime";

export default function MindHome() {
  const [workspaces, setWorkspaces] = useState<LocalWorkspace[]>([]);
  useEffect(() => {
    void Promise.resolve().then(() => setWorkspaces(listWorkspaces()));
  }, []);
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">GhostMind</p>
        <h1 className="text-2xl font-semibold">Agent investigations</h1>
        <p className="text-sm text-muted">
          Seven agents investigate equipment incidents from this device&apos;s ledger, cite every
          record they rely on, and propose actions. People approve; agents cannot. Without a model,
          the rule-based agents still run.
        </p>
      </header>
      {workspaces.length ? (
        <Card title="Workspaces on this device">
          <ul className="flex flex-col divide-y divide-border">
            {workspaces.map((w) => (
              <li key={w.ws}>
                <Link className="flex flex-col py-3 hover:text-accent-fg" href={`/mind/${w.ws}`}>
                  <span className="font-medium">{w.name}</span>
                  <span className="text-xs text-muted">
                    as {w.actor} · {w.ws}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Notice>
          No local workspace yet. Create one on the{" "}
          <Link className="text-accent-fg underline" href="/twin">
            TwinForge
          </Link>{" "}
          page.
        </Notice>
      )}
    </main>
  );
}
