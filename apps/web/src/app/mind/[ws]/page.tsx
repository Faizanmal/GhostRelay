"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { MindConsole } from "@/components/mind/console";
import { Notice } from "@/components/ui";
import { listWorkspaces, openRuntime } from "@/lib/field/runtime";
import { MindApp } from "@/lib/mind/runtime";

export default function MindWorkspace() {
  const { ws } = useParams<{ ws: string }>();
  const [app, setApp] = useState<MindApp | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const meta = listWorkspaces().find((w) => w.ws === ws);
    const opened = meta
      ? openRuntime(meta).then((rt) => MindApp.open(rt))
      : Promise.reject(new Error("This workspace is not on this device."));
    opened.then(setApp, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [ws]);
  if (error)
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <Notice>{error}</Notice>
        <Link className="text-accent hover:underline" href="/mind">
          Back
        </Link>
      </main>
    );
  if (!app) return <p className="px-4 py-8 text-muted">Opening the local ledger…</p>;
  return (
    <main className="mx-auto flex w-full max-w-[1700px] flex-1 flex-col gap-3 px-4 py-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">
            GhostMind · AI investigation, human decisions
          </p>
          <h1 className="text-xl font-semibold" data-testid="mind-ws-name">
            {app.field.meta.name}
          </h1>
        </div>
        <nav className="flex gap-3 text-sm">
          <Link className="text-accent hover:underline" href={`/twin/${ws}`}>
            TwinForge →
          </Link>
          <Link className="text-accent hover:underline" href={`/field/${ws}`}>
            FieldOps →
          </Link>
          <Link className="text-accent hover:underline" href={`/flows/${ws}`}>
            FlowEngine →
          </Link>
          <Link className="text-accent hover:underline" href="/knowledge">
            Knowledge →
          </Link>
        </nav>
      </header>
      <MindConsole app={app} />
    </main>
  );
}
