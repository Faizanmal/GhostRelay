"use client";

import { useState } from "react";
import { AppHeader } from "@/components/app-header";
import { Badge, Button, Card, ErrorText, formatTime } from "@/components/ui";
import { errorMessage, hub } from "@/lib/hub";
import { useRequireSession } from "@/lib/session";
import { useHub } from "@/lib/workspace";

interface SessionRow {
  id: string;
  auth_method: string;
  created_at: string;
  last_seen_at: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  ip: string | null;
  user_agent: string | null;
  active: boolean;
  current: boolean;
}

export default function SessionsPage() {
  const { me } = useRequireSession();
  const [sessions, loadError, reload] = useHub<SessionRow[]>(me ? "/v1/auth/sessions" : null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
        <h1 className="text-2xl font-semibold">Sessions</h1>
        <Card
          title="Signed-in browsers"
          actions={
            <Button
              variant="secondary"
              onClick={() =>
                void run(() => hub("/v1/auth/sessions/revoke-others", { method: "POST" }))
              }
            >
              Sign out other sessions
            </Button>
          }
        >
          <ErrorText message={error ?? loadError} />
          <p className="mb-3 text-xs text-muted">
            Sessions expire after 12 hours idle or 7 days in total.
          </p>
          <ul className="flex flex-col divide-y divide-border">
            {sessions?.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={s.active ? "active" : s.revoked_at ? "revoked" : "expired"}>
                      {s.active ? "active" : s.revoked_at ? "revoked" : "expired"}
                    </Badge>
                    <span className="text-sm">{s.auth_method}</span>
                    {s.current && <span className="text-xs text-accent-fg">this browser</span>}
                  </span>
                  <span className="break-all text-xs text-muted">
                    {s.user_agent ?? "unknown client"}
                  </span>
                  <span className="text-xs text-muted">
                    Started {formatTime(s.created_at)} · last seen {formatTime(s.last_seen_at)}
                    {s.revoked_reason ? ` · ${s.revoked_reason}` : ""}
                  </span>
                </div>
                {s.active && !s.current && (
                  <Button
                    variant="danger"
                    onClick={() =>
                      void run(() => hub(`/v1/auth/sessions/${s.id}`, { method: "DELETE" }))
                    }
                  >
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </main>
    </>
  );
}
