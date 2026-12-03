"use client";

import React, { type ReactNode, useState } from "react";
import { Button } from "@/components/ui";

/**
 * Command Center Layout
 *
 * Premium SaaS shell with:
 * - Sidebar navigation with collapsible state
 * - Top header with search and controls
 * - Main content area
 * - Right context panel (optional)
 */

export interface NavItem {
  id: string;
  label: string;
  icon?: ReactNode;
  href?: string;
  badge?: string | number;
  status?: "ok" | "warn" | "error";
}

/**
 * One navigation list for every Command Center screen. Every href is an existing route.
 * Audit and settings are per workspace (`/w/<slug>/audit`, `/w/<slug>/settings`), so they are
 * reached through the workspace list. Nodes, incidents and approvals are sample screens.
 */
export const COMMAND_CENTER_NAV: NavItem[] = [
  { id: "home", label: "🏠 Home", href: "/" },
  { id: "workspaces", label: "🏢 Workspaces, audit & settings", href: "/workspaces" },
  { id: "field", label: "🧰 FieldOps", href: "/field" },
  { id: "twin", label: "🏭 TwinForge", href: "/twin" },
  { id: "flows", label: "🔀 FlowEngine", href: "/flows" },
  { id: "mind", label: "🧠 GhostMind", href: "/mind" },
  { id: "knowledge", label: "📚 Knowledge Hub", href: "/knowledge" },
  { id: "verify", label: "🔐 Verify evidence", href: "/verify" },
  { id: "lab", label: "🧪 Blackout Labs", href: "/lab" },
  { id: "nodes", label: "🖥 Nodes (sample)", href: "/nodes" },
  { id: "incidents", label: "⚠️ Incidents (sample)", href: "/incidents" },
  { id: "approvals", label: "✅ Approvals (sample)", href: "/approvals" },
];

export function CommandCenterLayout({
  title,
  subtitle,
  navItems = COMMAND_CENTER_NAV,
  simulated,
  children,
  contextPanel,
  onSearch,
  actions,
}: {
  title: string;
  subtitle?: string;
  navItems?: NavItem[];
  /** Required so every screen states whether its data is real (AGENTS.md rule 13). */
  simulated: boolean;
  children: ReactNode;
  contextPanel?: ReactNode;
  onSearch?: (query: string) => void;
  actions?: ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  return (
    <div className="flex h-screen flex-col bg-background text-foreground overflow-hidden">
      {/* ================================================================== */}
      {/* Header: Search, controls, user menu */}
      {/* ================================================================== */}
      <header className="border-b border-border bg-panel px-4 py-3 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <h1 className="text-lg sm:text-xl font-semibold">{title}</h1>
            {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
          </div>

          {/* Filter box: only on screens that pass onSearch, so it never shows as a dead control. */}
          {onSearch && (
            <div className="flex-1 max-w-xs">
              <input
                type="search"
                aria-label="Filter this list"
                placeholder="Filter this list…"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  onSearch?.(e.target.value);
                }}
                className="
                w-full h-10 rounded-md border border-border bg-background px-3
                text-sm text-foreground placeholder-muted
                focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
              "
              />
            </div>
          )}

          {/* Header actions */}
          {actions && <div className="flex gap-2">{actions}</div>}
        </div>
      </header>

      {/* ================================================================== */}
      {/* Main content area: Sidebar + content + context */}
      {/* ================================================================== */}
      <div className="flex flex-1 overflow-hidden gap-0">
        {/* Sidebar */}
        {sidebarOpen && (
          <aside
            className="
            w-56 border-r border-border bg-panel overflow-y-auto
            hidden sm:block
            transition-all duration-200
          "
          >
            <nav className="p-3 space-y-1">
              {navItems.map((item) => (
                <NavButton key={item.id} item={item} />
              ))}
            </nav>
          </aside>
        )}

        {/* Content area */}
        <main className="flex-1 overflow-y-auto">
          <div className="p-4 sm:p-6 space-y-4">
            {simulated && (
              <div
                role="note"
                data-testid="simulated-label"
                className="rounded-md border border-warn/60 bg-warn/10 px-4 py-3 text-sm"
              >
                <strong className="mr-2 rounded border border-warn px-1.5 py-0.5 text-xs font-semibold text-warn">
                  SIMULATED
                </strong>
                Sample data for layout preview. Nothing on this screen comes from your workspaces or
                devices, and its actions do nothing. Real data lives under{" "}
                <a className="text-accent-fg underline" href="/workspaces">
                  Workspaces
                </a>{" "}
                and the module screens in the sidebar.
              </div>
            )}
            {children}
          </div>
        </main>

        {/* Context panel (right side) */}
        {contextPanel && (
          <aside
            className="
            w-80 border-l border-border bg-panel overflow-y-auto
            hidden lg:block
            transition-all duration-200
          "
          >
            <div className="p-4 space-y-4">{contextPanel}</div>
          </aside>
        )}
      </div>

      {/* Toggle sidebar on mobile */}
      <div className="sm:hidden fixed bottom-4 left-4 z-50">
        <Button size="sm" onClick={() => setSidebarOpen(!sidebarOpen)} title="Toggle navigation">
          {sidebarOpen ? "Close" : "Menu"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Navigation button with status indicator and badge
 */
function NavButton({ item }: { item: NavItem }) {
  const statusColor =
    {
      ok: "text-ok",
      warn: "text-warn",
      error: "text-bad",
    }[item.status ?? "ok"] ?? "text-ok";

  return (
    <a
      href={item.href || "#"}
      className="
        block px-3 py-2 rounded-md text-sm font-medium
        text-foreground hover:bg-border/40
        active:bg-accent/20 active:text-accent
        focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2
        transition-colors duration-150
        flex items-center justify-between gap-2
      "
    >
      <span className="flex items-center gap-2">
        {item.icon && <span className={`text-lg ${statusColor}`}>{item.icon}</span>}
        <span>{item.label}</span>
      </span>
      {item.badge && (
        <span className="text-xs bg-accent/20 text-accent-fg px-2 py-1 rounded-full">
          {item.badge}
        </span>
      )}
    </a>
  );
}
