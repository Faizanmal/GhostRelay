"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { Button, Card, ErrorText, Notice, formatTime } from "@/components/ui";
import { errorMessage, hub } from "@/lib/hub";
import { useSession } from "@/lib/session";

interface Preview {
  workspace_name: string;
  workspace_slug: string;
  role: string;
  role_name: string;
  expires_at: string;
  email_hint: string;
}

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const { me, loading, refresh } = useSession();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const here = `/invite/${token}`;

  useEffect(() => {
    hub<Preview>(`/v1/invitations/${encodeURIComponent(token)}`).then(setPreview, (e: unknown) =>
      setError(errorMessage(e)),
    );
  }, [token]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await hub(`/v1/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" });
      await refresh();
      if (preview) router.push(`/w/${preview.workspace_slug}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-10">
        <h1 className="text-2xl font-semibold">Workspace invitation</h1>
        <Card>
          {!preview ? (
            error ? (
              <ErrorText message={error} />
            ) : (
              <p className="text-muted">Loading…</p>
            )
          ) : (
            <div className="flex flex-col gap-3">
              <p>
                You are invited to <strong>{preview.workspace_name}</strong> as{" "}
                <strong>{preview.role_name}</strong>.
              </p>
              <p className="text-xs text-muted">
                For {preview.email_hint} · expires {formatTime(preview.expires_at)}
              </p>
              {loading ? null : me ? (
                <>
                  <p className="text-sm text-muted">
                    Signed in as {me.user.email}. The invitation must match this email.
                  </p>
                  <ErrorText message={error} />
                  <Button onClick={() => void accept()} disabled={busy}>
                    Accept invitation
                  </Button>
                </>
              ) : (
                <Notice>
                  <Link
                    className="text-accent hover:underline"
                    href={`/signup?next=${encodeURIComponent(here)}`}
                  >
                    Create an account
                  </Link>{" "}
                  or{" "}
                  <Link
                    className="text-accent hover:underline"
                    href={`/login?next=${encodeURIComponent(here)}`}
                  >
                    sign in
                  </Link>{" "}
                  with the invited email to accept.
                </Notice>
              )}
            </div>
          )}
        </Card>
      </main>
    </>
  );
}
