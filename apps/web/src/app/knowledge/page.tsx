"use client";

import Link from "next/link";
import { AppHeader } from "@/components/app-header";
import { Card, Notice } from "@/components/ui";
import { useRequireSession } from "@/lib/session";

export default function KnowledgeHome() {
  const { me, loading } = useRequireSession();
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
        <header className="flex flex-col gap-1">
          <p className="text-xs uppercase tracking-widest text-muted">Knowledge Hub</p>
          <h1 className="text-2xl font-semibold">Manuals, procedures and records you can ask</h1>
          <p className="text-sm text-muted">
            Upload operating documents, search them, and get answers that quote their sources. You
            only ever see documents your role allows. Download collections to keep working during an
            outage.
          </p>
        </header>
        {loading || !me ? (
          <p className="text-muted">Loading…</p>
        ) : me.workspaces.length === 0 ? (
          <Notice>
            You are not a member of a workspace yet. Create one on the{" "}
            <Link className="text-accent hover:underline" href="/workspaces">
              Workspaces
            </Link>{" "}
            page.
          </Notice>
        ) : (
          <Card title="Workspaces">
            <ul className="flex flex-col divide-y divide-border">
              {me.workspaces.map((w) => (
                <li key={w.id}>
                  <Link
                    href={`/knowledge/${w.id}`}
                    className="flex flex-col py-3 hover:text-accent"
                  >
                    <span className="font-medium">{w.name}</span>
                    <span className="text-xs text-muted">{w.slug}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </main>
    </>
  );
}
