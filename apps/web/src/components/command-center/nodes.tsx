"use client";

import { Card, Button, Badge, Notice, StatusDot } from "@/components/ui";
import { CommandCenterLayout, type NavItem } from "./layout";
import React, { useState } from "react";

/**
 * Nodes Screen
 *
 * Real-time view of all nodes with operational status,
 * connection status, sync state, and resource usage
 */

interface Node {
  id: string;
  name: string;
  environment: "production" | "staging" | "development" | "edge";
  status: "online" | "offline" | "degraded" | "syncing";
  lastHeartbeat: string;
  eventCount: number;
  pendingSync: number;
  storageUsed: number; // bytes
  storageTotal: number; // bytes
  cpuUsage: number;
  memoryUsage: number;
  version: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "workspaces", label: "🏢 Workspaces", href: "/" },
  { id: "nodes", label: "🖥 Nodes", href: "/nodes", badge: 12 },
  { id: "events", label: "📋 Events", href: "/events" },
  { id: "incidents", label: "⚠️ Incidents", href: "/incidents", status: "warn" },
  { id: "approvals", label: "✅ Approvals", href: "/approvals" },
  { id: "audit", label: "🔐 Audit Log", href: "/audit" },
  { id: "settings", label: "⚙️ Settings", href: "/settings" },
];

export function NodesScreen() {
  const [nodes] = useState<Node[]>([
    {
      id: "node-prod-a1",
      name: "prod-site-a-primary",
      environment: "production",
      status: "online",
      lastHeartbeat: "2 seconds ago",
      eventCount: 42856,
      pendingSync: 0,
      storageUsed: 2.3e9,
      storageTotal: 100e9,
      cpuUsage: 34,
      memoryUsage: 52,
      version: "26.1.0",
    },
    {
      id: "node-prod-a2",
      name: "prod-site-a-secondary",
      environment: "production",
      status: "online",
      lastHeartbeat: "1 second ago",
      eventCount: 42856,
      pendingSync: 0,
      storageUsed: 2.3e9,
      storageTotal: 100e9,
      cpuUsage: 28,
      memoryUsage: 48,
      version: "26.1.0",
    },
    {
      id: "node-prod-b1",
      name: "prod-site-b-primary",
      environment: "production",
      status: "degraded",
      lastHeartbeat: "35 seconds ago",
      eventCount: 41203,
      pendingSync: 156,
      storageUsed: 2.1e9,
      storageTotal: 100e9,
      cpuUsage: 89,
      memoryUsage: 91,
      version: "26.1.0",
    },
    {
      id: "node-stage-1",
      name: "staging-primary",
      environment: "staging",
      status: "online",
      lastHeartbeat: "3 seconds ago",
      eventCount: 5621,
      pendingSync: 0,
      storageUsed: 245e6,
      storageTotal: 10e9,
      cpuUsage: 12,
      memoryUsage: 22,
      version: "26.1.0-rc1",
    },
  ]);

  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const filteredNodes = nodes.filter(
    (node) =>
      node.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      node.id.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const formatBytes = (bytes: number) => {
    const units = ["B", "KB", "MB", "GB"];
    let size = bytes;
    let unitIdx = 0;
    while (size >= 1024 && unitIdx < units.length - 1) {
      size /= 1024;
      unitIdx++;
    }
    return `${size.toFixed(1)} ${units[unitIdx]}`;
  };

  const storagePercent = (node: Node) => Math.round((node.storageUsed / node.storageTotal) * 100);
  const storageStatus = (percent: number) => (percent > 80 ? "bad" : percent > 50 ? "warn" : "ok");

  const statusColor = (status: Node["status"]) => {
    const colors = {
      online: "text-ok",
      offline: "text-bad",
      degraded: "text-warn",
      syncing: "text-info",
    };
    return colors[status];
  };

  const statusLabel = (status: Node["status"]) => {
    const labels = {
      online: "Online",
      offline: "Offline",
      degraded: "Degraded",
      syncing: "Syncing",
    };
    return labels[status];
  };

  return (
    <CommandCenterLayout
      title="Nodes"
      subtitle="Monitor operational status across your distributed system"
      navItems={NAV_ITEMS}
      onSearch={setSearchQuery}
    >
      {/* Status summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        {[
          {
            label: "Online",
            count: nodes.filter((n) => n.status === "online").length,
            color: "ok",
          },
          {
            label: "Degraded",
            count: nodes.filter((n) => n.status === "degraded").length,
            color: "warn",
          },
          {
            label: "Offline",
            count: nodes.filter((n) => n.status === "offline").length,
            color: "bad",
          },
          { label: "Total", count: nodes.length, color: "info" },
        ].map((stat) => (
          <Card key={stat.label} compact>
            <div className="text-center">
              <p className="text-xs text-muted mb-1">{stat.label}</p>
              <p className={`text-2xl font-bold text-${stat.color}`}>{stat.count}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* Nodes table */}
      <Card title="All Nodes">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs font-semibold text-muted">
                <th className="pb-2 pr-3">Node</th>
                <th className="pb-2 px-3">Status</th>
                <th className="pb-2 px-3">Storage</th>
                <th className="pb-2 px-3">CPU</th>
                <th className="pb-2 px-3">Memory</th>
                <th className="pb-2 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredNodes.map((node) => {
                const storageP = storagePercent(node);
                return (
                  <tr
                    key={node.id}
                    className="border-b border-border/40 hover:bg-border/20 transition-colors"
                  >
                    <td className="py-3 pr-3">
                      <div>
                        <p className="font-medium">{node.name}</p>
                        <p className="text-xs text-muted">{node.id}</p>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <Badge tone={node.status}>{statusLabel(node.status)}</Badge>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-xs">
                        <p>
                          {formatBytes(node.storageUsed)} / {formatBytes(node.storageTotal)}
                        </p>
                        <div className="mt-1 w-24 bg-border rounded-full h-1.5">
                          <div
                            className={`h-full rounded-full transition-all duration-300 bg-${storageStatus(storageP)}`}
                            style={{ width: `${storageP}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-xs">
                        <p>{node.cpuUsage}%</p>
                        <div className="mt-1 w-24 bg-border rounded-full h-1.5">
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${node.cpuUsage}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-xs">
                        <p>{node.memoryUsage}%</p>
                        <div className="mt-1 w-24 bg-border rounded-full h-1.5">
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${node.memoryUsage}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setSelectedNode(node.id)}>
                        Details
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Node detail panel */}
      {selectedNode && (
        <Card
          title={`Node: ${nodes.find((n) => n.id === selectedNode)?.name}`}
          actions={
            <Button variant="ghost" size="sm" onClick={() => setSelectedNode(null)}>
              ×
            </Button>
          }
        >
          {(() => {
            const node = nodes.find((n) => n.id === selectedNode);
            if (!node) return null;
            return (
              <div className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-muted">ID</p>
                    <p className="font-mono text-xs">{node.id}</p>
                  </div>
                  <div>
                    <p className="text-muted">Version</p>
                    <p>{node.version}</p>
                  </div>
                  <div>
                    <p className="text-muted">Environment</p>
                    <p className="capitalize">{node.environment}</p>
                  </div>
                  <div>
                    <p className="text-muted">Events</p>
                    <p>{node.eventCount.toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-muted">Pending Sync</p>
                    <p>{node.pendingSync}</p>
                  </div>
                  <div>
                    <p className="text-muted">Last Heartbeat</p>
                    <p>{node.lastHeartbeat}</p>
                  </div>
                </div>
              </div>
            );
          })()}
        </Card>
      )}
    </CommandCenterLayout>
  );
}
