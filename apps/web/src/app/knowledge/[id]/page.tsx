"use client";

import { useParams } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { KnowledgeApp } from "@/components/knowledge/app";
import { useRequireSession } from "@/lib/session";

export default function KnowledgeWorkspace() {
  const { id } = useParams<{ id: string }>();
  const { me, loading } = useRequireSession();
  return (
    <>
      <AppHeader />
      {loading || !me ? (
        <p className="px-4 py-8 text-muted">Loading…</p>
      ) : (
        <KnowledgeApp workspaceId={id} />
      )}
    </>
  );
}
