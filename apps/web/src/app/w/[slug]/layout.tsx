"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/app-header";
import { Notice } from "@/components/ui";
import { WorkspaceProvider, useWorkspaceState } from "@/lib/workspace";

const TABS: { href: string; label: string; permission?: string }[] = [
  { href: "", label: "Overview" },
  { href: "/devices", label: "Devices" },
  { href: "/members", label: "Members", permission: "members:read" },
  { href: "/audit", label: "Audit", permission: "audit:read" },
  { href: "/settings", label: "Settings" },
];

function Shell({ children }: { children: ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const { workspace, error, can } = useWorkspaceState();
  const base = `/w/${slug}`;
  if (error) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <h1 className="mb-4 text-2xl font-semibold">Workspace unavailable</h1>
        <Notice>{error}</Notice>
        <p className="mt-4">
          <Link className="text-accent hover:underline" href="/workspaces">
            Back to workspaces
          </Link>
        </p>
      </main>
    );
  }
  if (!workspace) return <p className="px-4 py-8 text-muted">Loading…</p>;
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6">
      <div className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">Workspace</p>
        <h1 className="text-2xl font-semibold" data-testid="workspace-name">
          {workspace.name}
        </h1>
        <p className="text-xs text-muted">Your roles: {workspace.my_roles.join(", ") || "none"}</p>
      </div>
      <nav aria-label="Workspace" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex min-w-max gap-1 border-b border-border">
          {TABS.filter((t) => !t.permission || can(t.permission)).map((t) => {
            const href = `${base}${t.href}`;
            const active = t.href === "" ? pathname === base : pathname.startsWith(href);
            return (
              <li key={t.label}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`block px-3 py-2 text-sm ${active ? "border-b-2 border-accent text-foreground" : "text-muted hover:text-foreground"}`}
                >
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </main>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <WorkspaceProvider>
        <Shell>{children}</Shell>
      </WorkspaceProvider>
    </>
  );
}
