"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { TwinApp } from "@/components/twin/app";
import { Notice } from "@/components/ui";
import { listWorkspaces, openRuntime } from "@/lib/field/runtime";
import { openTwin, type TwinRuntime } from "@/lib/twin/runtime";

export default function TwinWorkspace() {
  const { ws } = useParams<{ ws: string }>();
  const [rt, setRt] = useState<TwinRuntime | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const meta = listWorkspaces().find((w) => w.ws === ws);
    const opened = meta
      ? openRuntime(meta).then(openTwin)
      : Promise.reject(new Error("This workspace is not on this device."));
    opened.then(setRt, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [ws]);
  if (error)
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <Notice>{error}</Notice>
        <Link className="text-accent hover:underline" href="/twin">
          Back
        </Link>
      </main>
    );
  if (!rt)
    return <p className="px-4 py-8 text-muted">Opening the local ledger and telemetry store…</p>;
  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 px-4 py-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">
            <Link href="/twin" className="hover:underline">
              TwinForge
            </Link>{" "}
            · digital twin · offline-first
          </p>
          <h1 className="text-xl font-semibold" data-testid="twin-ws-name">
            {rt.field.meta.name}
          </h1>
        </div>
        <Link className="text-sm text-accent hover:underline" href={`/field/${ws}`}>
          FieldOps for this workspace →
        </Link>
      </header>
      <TwinApp rt={rt} ws={ws} />
    </main>
  );
}
