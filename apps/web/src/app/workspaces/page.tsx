"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AppHeader } from "@/components/app-header";
import { Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import { errorMessage, hub, type WorkspaceDetail } from "@/lib/hub";
import { slugify } from "@/lib/nav";
import { useRequireSession } from "@/lib/session";

export default function WorkspacesPage() {
  const { me, loading, refresh } = useRequireSession();
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ws = await hub<WorkspaceDetail>("/v1/workspaces", {
        method: "POST",
        body: { name, slug },
      });
      await refresh();
      router.push(`/w/${ws.slug}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
        <h1 className="text-2xl font-semibold">Workspaces</h1>
        {loading || !me ? (
          <p className="text-muted">Loading…</p>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            <Card title="Your workspaces">
              {me.workspaces.length === 0 ? (
                <Notice>
                  You are not a member of any workspace yet. Create one, or open an invitation link.
                </Notice>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {me.workspaces.map((w) => (
                    <li key={w.id}>
                      <Link
                        href={`/w/${w.slug}`}
                        className="flex flex-col py-3 hover:text-accent-fg"
                      >
                        <span className="font-medium">{w.name}</span>
                        <span className="text-xs text-muted">{w.slug}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Create a workspace">
              <form onSubmit={(e) => void create(e)} className="flex flex-col gap-3">
                <Field
                  label="Name"
                  name="name"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!slugEdited) setSlug(slugify(e.target.value));
                  }}
                />
                <Field
                  label="Slug"
                  name="slug"
                  required
                  minLength={3}
                  maxLength={40}
                  pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]"
                  value={slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(e.target.value);
                  }}
                  hint="Lowercase letters, digits and hyphens. Used in URLs."
                />
                <ErrorText message={error} />
                <Button type="submit" disabled={busy}>
                  {busy ? "Creating…" : "Create workspace"}
                </Button>
                <p className="text-xs text-muted">
                  You become the owner. A workspace signing key is generated and wrapped with the
                  hub key-encryption key.
                </p>
              </form>
            </Card>
          </div>
        )}
      </main>
    </>
  );
}
