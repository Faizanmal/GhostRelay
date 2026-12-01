"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { hub } from "@/lib/hub";
import { useSession } from "@/lib/session";

export function AppHeader() {
  const { me, refresh } = useSession();
  const router = useRouter();
  async function logout() {
    try {
      await hub("/v1/auth/logout", { method: "POST" });
    } finally {
      await refresh();
      router.push("/login");
    }
  }
  return (
    <header className="border-b border-border bg-panel">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href={me ? "/workspaces" : "/"} className="font-semibold tracking-tight">
          GhostRelay
        </Link>
        {me && (
          <nav aria-label="Account" className="flex flex-wrap items-center gap-3 text-sm">
            <span className="hidden text-muted sm:inline" data-testid="signed-in-as">
              {me.user.email}
            </span>
            <Link href="/workspaces" className="hover:underline">
              Workspaces
            </Link>
            <Link href="/knowledge" className="hover:underline">
              Knowledge
            </Link>
            <Link href="/account/sessions" className="hover:underline">
              Sessions
            </Link>
            <button type="button" onClick={() => void logout()} className="hover:underline">
              Sign out
            </button>
          </nav>
        )}
      </div>
    </header>
  );
}
