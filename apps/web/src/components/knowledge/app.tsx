"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Collection, KnowledgeStatus } from "@ghostrelay/knowledge";
import { Badge, Card, ErrorText, Notice } from "@/components/ui";
import { errorMessage, hub, type WorkspaceDetail } from "@/lib/hub";
import { hubClient } from "@/lib/knowledge/runtime";
import { Assistant } from "./assistant";
import { Library, type Caps } from "./library";
import { OfflinePanel } from "./offline";

type Tab = "assistant" | "library" | "offline";
const TABS: { id: Tab; label: string }[] = [
  { id: "assistant", label: "Assistant" },
  { id: "library", label: "Library" },
  { id: "offline", label: "Offline" },
];

function StatusStrip({ status }: { status: KnowledgeStatus | null }) {
  if (!status) return null;
  const v = status.versions_by_status;
  const working = (v["queued"] ?? 0) + (v["processing"] ?? 0);
  return (
    <dl
      className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4"
      aria-label="Index status"
      data-testid="kb-status"
    >
      <div>
        <dt className="text-xs text-muted">Documents</dt>
        <dd>{status.documents}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Indexed passages</dt>
        <dd>
          {status.chunks} ({status.chunks_embedded} embedded)
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Processing</dt>
        <dd>
          {working > 0 ? `${String(working)} waiting` : "idle"}
          {(v["failed"] ?? 0) > 0 && <span className="text-bad"> · {v["failed"]} failed</span>}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted">Embeddings</dt>
        <dd>
          {status.embedding.model_id} <Badge>{status.embedding.locality}</Badge>
          {!status.embedding.semantic && (
            <span className="block text-xs text-muted">lexical, not semantic</span>
          )}
          {status.embed_pending_versions > 0 && (
            <span className="block text-xs text-warn">{status.embed_pending_versions} pending</span>
          )}
        </dd>
      </div>
    </dl>
  );
}

export function KnowledgeApp({ workspaceId }: { workspaceId: string }) {
  const client = useMemo(() => hubClient(workspaceId), [workspaceId]);
  const [tab, setTab] = useState<Tab>("assistant");
  const [ws, setWs] = useState<WorkspaceDetail | null>(null);
  const [status, setStatus] = useState<KnowledgeStatus | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(() => {
    client.status().then(setStatus, (e: unknown) => {
      setError(errorMessage(e));
    });
    client.collections().then(setCollections, () => {
      setCollections([]);
    });
  }, [client]);

  useEffect(() => {
    hub<WorkspaceDetail>(`/v1/workspaces/${workspaceId}`).then(setWs, (e: unknown) => {
      setError(errorMessage(e));
    });
    refreshStatus();
  }, [workspaceId, refreshStatus]);

  const caps: Caps = useMemo(() => {
    const perms = new Set(ws?.my_permissions ?? []);
    const scoped = (ws as { my_scoped_permissions?: string[] } | null)?.my_scoped_permissions ?? [];
    const has = (p: string) => perms.has(p) || scoped.some((s) => s.startsWith(`${p}@`));
    return { write: has("kb:write"), manage: perms.has("kb:manage"), download: has("kb:download") };
  }, [ws]);

  if (error && !ws)
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <Notice>{error}</Notice>
        <Link className="text-accent hover:underline" href="/knowledge">
          Back
        </Link>
      </main>
    );

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">Knowledge Hub</p>
          <h1 className="text-2xl font-semibold" data-testid="kb-ws-name">
            {ws?.name ?? "…"}
          </h1>
        </div>
        <Link className="text-sm text-accent hover:underline" href={`/w/${ws?.slug ?? ""}`}>
          Workspace →
        </Link>
      </header>
      <Card>
        <StatusStrip status={status} />
        <ErrorText message={error} />
      </Card>
      <nav aria-label="Knowledge sections" className="flex gap-1 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            data-testid={`tab-${t.id}`}
            className={`min-h-10 border-b-2 px-4 text-sm ${tab === t.id ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
            onClick={() => {
              setTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === "assistant" && (
        <Assistant client={client} status={status} collections={collections.map((c) => c.name)} />
      )}
      {tab === "library" && <Library client={client} caps={caps} refreshStatus={refreshStatus} />}
      {tab === "offline" && <OfflinePanel client={client} caps={caps} collections={collections} />}
    </main>
  );
}
