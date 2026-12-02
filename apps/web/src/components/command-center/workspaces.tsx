"use client";

import { Card, Button, Badge, Notice, Spinner } from "@/components/ui";
import { CommandCenterLayout, type NavItem } from "./layout";
import React, { useState } from "react";

/**
 * Workspaces Screen
 *
 * List all workspaces with status, members, and quick actions
 */

interface Workspace {
  id: string;
  name: string;
  description: string;
  status: "online" | "offline" | "degraded";
  nodeCount: number;
  memberCount: number;
  lastSyncedAt: string;
  createdAt: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "workspaces", label: "🏢 Workspaces", href: "/", badge: 3 },
  { id: "nodes", label: "🖥 Nodes", href: "/nodes" },
  { id: "events", label: "📋 Events", href: "/events" },
  { id: "incidents", label: "⚠️ Incidents", href: "/incidents", badge: 2, status: "warn" },
  { id: "approvals", label: "✅ Approvals", href: "/approvals" },
  { id: "audit", label: "🔐 Audit Log", href: "/audit" },
  { id: "settings", label: "⚙️ Settings", href: "/settings" },
];

export function WorkspacesScreen() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([
    {
      id: "ws-prod-001",
      name: "Production",
      description: "Live operations - 3 sites",
      status: "online",
      nodeCount: 9,
      memberCount: 12,
      lastSyncedAt: "2 minutes ago",
      createdAt: "2026-01-15",
    },
    {
      id: "ws-staging-001",
      name: "Staging",
      description: "Pre-production testing",
      status: "online",
      nodeCount: 3,
      memberCount: 5,
      lastSyncedAt: "5 seconds ago",
      createdAt: "2026-02-01",
    },
    {
      id: "ws-dev-001",
      name: "Development",
      description: "Local development environment",
      status: "degraded",
      nodeCount: 1,
      memberCount: 1,
      lastSyncedAt: "1 hour ago",
      createdAt: "2026-01-01",
    },
  ]);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedWorkspace, setSelectedWorkspace] = useState<string | null>(null);

  const filteredWorkspaces = workspaces.filter(
    (ws) =>
      ws.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      ws.description.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const statusIndicator = (status: Workspace["status"]) => {
    const colors = {
      online: "text-ok",
      offline: "text-bad",
      degraded: "text-warn",
    };
    const icons = {
      online: "🟢",
      offline: "🔴",
      degraded: "🟡",
    };
    return (
      <span className={`text-lg ${colors[status]}`} title={`Status: ${status}`}>
        {icons[status]}
      </span>
    );
  };

  return (
    <CommandCenterLayout
      title="Workspaces"
      subtitle="Manage and monitor your distributed nodes"
      navItems={NAV_ITEMS}
      onSearch={setSearchQuery}
      actions={
        <Button variant="primary" size="md">
          + New Workspace
        </Button>
      }
    >
      {/* Empty state */}
      {filteredWorkspaces.length === 0 && (
        <Card>
          <div className="text-center py-8">
            <p className="text-muted mb-2">No workspaces found</p>
            <Button variant="secondary">Create First Workspace</Button>
          </div>
        </Card>
      )}

      {/* Workspaces grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredWorkspaces.map((workspace) => (
          <Card key={workspace.id} compact>
            <div className="space-y-3">
              {/* Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    {statusIndicator(workspace.status)}
                    <h3 className="font-semibold">{workspace.name}</h3>
                  </div>
                  <p className="text-xs text-muted">{workspace.description}</p>
                </div>
              </div>

              {/* Stats */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="border border-border/40 rounded px-2 py-1.5">
                  <p className="text-muted">Nodes</p>
                  <p className="font-semibold">{workspace.nodeCount}</p>
                </div>
                <div className="border border-border/40 rounded px-2 py-1.5">
                  <p className="text-muted">Members</p>
                  <p className="font-semibold">{workspace.memberCount}</p>
                </div>
              </div>

              {/* Sync status */}
              <div className="text-xs text-muted">Synced: {workspace.lastSyncedAt}</div>

              {/* Actions */}
              <div className="flex gap-2 pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => setSelectedWorkspace(workspace.id)}
                >
                  Open
                </Button>
                <Button variant="ghost" size="sm">
                  ⋯
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Detail panel */}
      {selectedWorkspace && (
        <Card
          title="Workspace Details"
          actions={
            <Button variant="ghost" size="sm" onClick={() => setSelectedWorkspace(null)}>
              ×
            </Button>
          }
        >
          <p className="text-sm text-muted">
            Workspace: {workspaces.find((ws) => ws.id === selectedWorkspace)?.name}
          </p>
        </Card>
      )}
    </CommandCenterLayout>
  );
}
