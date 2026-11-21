"use client";

import { Card, Button, Badge, Notice } from "@/components/ui";
import { CommandCenterLayout, type NavItem } from "./layout";
import React, { useState } from "react";

/**
 * Approvals Screen
 *
 * Review and approve critical actions:
 * - Device enrollment
 * - Member role changes
 * - Workflow approvals
 * - Recovery procedures
 */

interface Approval {
  id: string;
  type: "device-enrollment" | "role-change" | "workflow" | "recovery";
  title: string;
  description: string;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  status: "pending" | "approved" | "rejected";
  requiredApprovals: number;
  currentApprovals: number;
  parameters?: Record<string, unknown>;
}

const NAV_ITEMS: NavItem[] = [
  { id: "workspaces", label: "🏢 Workspaces", href: "/" },
  { id: "nodes", label: "🖥 Nodes", href: "/nodes" },
  { id: "events", label: "📋 Events", href: "/events" },
  { id: "incidents", label: "⚠️ Incidents", href: "/incidents", status: "warn" },
  { id: "approvals", label: "✅ Approvals", href: "/approvals", badge: 4 },
  { id: "audit", label: "🔐 Audit Log", href: "/audit" },
  { id: "settings", label: "⚙️ Settings", href: "/settings" },
];

export function ApprovalsScreen() {
  const [approvals, setApprovals] = useState<Approval[]>([
    {
      id: "apr-001",
      type: "device-enrollment",
      title: "Enroll field-device-01",
      description: "Field technician requesting device enrollment at Site A",
      requestedBy: "Alice Chen (field-tech@site-a)",
      requestedAt: "5 minutes ago",
      expiresAt: "in 23 hours 55 minutes",
      status: "pending",
      requiredApprovals: 1,
      currentApprovals: 0,
      parameters: {
        deviceId: "field-device-01",
        site: "Site A",
        role: "field-operator",
      },
    },
    {
      id: "apr-002",
      type: "role-change",
      title: "Promote Bob to Site Admin",
      description: "Bob Rodriguez requesting elevated permissions at Site B",
      requestedBy: "Bob Rodriguez",
      requestedAt: "12 minutes ago",
      expiresAt: "in 23 hours 48 minutes",
      status: "pending",
      requiredApprovals: 2,
      currentApprovals: 1,
      parameters: {
        userId: "bob-rodriguez",
        from: "member",
        to: "site-admin",
        site: "Site B",
      },
    },
    {
      id: "apr-003",
      type: "workflow",
      title: "Approve: Emergency site failover",
      description: "Automated workflow requesting manual approval for failover",
      requestedBy: "System (workflow: emergency-failover-v2)",
      requestedAt: "2 hours ago",
      expiresAt: "in 22 hours",
      status: "pending",
      requiredApprovals: 1,
      currentApprovals: 0,
      parameters: {
        fromSite: "Site A (Primary)",
        toSite: "Site A (Secondary)",
        reason: "Primary cluster degraded",
      },
    },
    {
      id: "apr-004",
      type: "device-enrollment",
      title: "Enroll monitor-cam-03",
      description: "Security camera enrollment at Main Entrance",
      requestedBy: "Security Team",
      requestedAt: "3 hours ago",
      expiresAt: "in 21 hours",
      status: "approved",
      requiredApprovals: 1,
      currentApprovals: 1,
      parameters: {
        deviceId: "monitor-cam-03",
        location: "Main Entrance",
      },
    },
  ]);

  const [selectedApproval, setSelectedApproval] = useState<string | null>(null);

  const typeIcon = (type: Approval["type"]) => {
    const icons = {
      "device-enrollment": "📱",
      "role-change": "👤",
      "workflow": "⚙️",
      "recovery": "🔄",
    };
    return icons[type];
  };

  const typeLabel = (type: Approval["type"]) => {
    const labels = {
      "device-enrollment": "Device Enrollment",
      "role-change": "Role Change",
      "workflow": "Workflow Approval",
      "recovery": "Recovery Procedure",
    };
    return labels[type];
  };

  const handleApprove = (approvalId: string) => {
    setApprovals((prev) =>
      prev.map((app) =>
        app.id === approvalId
          ? { ...app, status: "approved", currentApprovals: app.requiredApprovals }
          : app
      )
    );
  };

  const handleReject = (approvalId: string) => {
    setApprovals((prev) =>
      prev.map((app) =>
        app.id === approvalId ? { ...app, status: "rejected" } : app
      )
    );
  };

  const pendingApprovals = approvals.filter((a) => a.status === "pending");

  return (
    <CommandCenterLayout
      title="Approvals"
      subtitle="Review and approve critical actions"
      navItems={NAV_ITEMS}
    >
      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          {
            label: "Pending",
            count: pendingApprovals.length,
            color: "warn",
          },
          {
            label: "Approved",
            count: approvals.filter((a) => a.status === "approved").length,
            color: "ok",
          },
          {
            label: "Rejected",
            count: approvals.filter((a) => a.status === "rejected").length,
            color: "bad",
          },
        ].map((stat) => (
          <Card key={stat.label} compact>
            <div className="text-center">
              <p className="text-xs text-muted mb-1">{stat.label}</p>
              <p className={`text-2xl font-bold text-${stat.color}`}>{stat.count}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* Pending approvals */}
      {pendingApprovals.length > 0 && (
        <>
          <Notice tone="warn">
            You have <strong>{pendingApprovals.length}</strong> approval(s) pending
            your review
          </Notice>

          <div className="space-y-4">
            {pendingApprovals.map((approval) => (
              <Card
                key={approval.id}
                title={
                  <div className="flex items-center gap-2">
                    <span>{typeIcon(approval.type)}</span>
                    <span>{approval.title}</span>
                  </div>
                }
                actions={
                  <div className="flex gap-2">
                    <span className="text-xs text-muted">
                      {approval.currentApprovals}/{approval.requiredApprovals}
                    </span>
                    <div className="w-8 h-1.5 bg-border rounded-full">
                      <div
                        className="h-full bg-accent rounded-full transition-all"
                        style={{
                          width: `${(approval.currentApprovals / approval.requiredApprovals) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                }
              >
                <div className="space-y-3">
                  <p className="text-sm text-foreground">{approval.description}</p>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-muted">Type</p>
                      <p>{typeLabel(approval.type)}</p>
                    </div>
                    <div>
                      <p className="text-muted">Requested By</p>
                      <p>{approval.requestedBy}</p>
                    </div>
                    <div>
                      <p className="text-muted">Requested</p>
                      <p>{approval.requestedAt}</p>
                    </div>
                    <div>
                      <p className="text-muted">Expires</p>
                      <p>{approval.expiresAt}</p>
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => handleApprove(approval.id)}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => handleReject(approval.id)}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelectedApproval(approval.id)}
                    >
                      View Details
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* All approvals */}
      <Card title="All Approvals">
        <div className="space-y-2">
          {approvals.map((approval) => (
            <div
              key={approval.id}
              className="p-3 border border-border/40 rounded-md flex items-center justify-between hover:bg-border/20 transition-colors"
            >
              <div className="flex-1">
                <p className="font-medium text-sm">{approval.title}</p>
                <p className="text-xs text-muted">{typeLabel(approval.type)}</p>
              </div>
              <Badge tone={approval.status}>{approval.status}</Badge>
            </div>
          ))}
        </div>
      </Card>

      {/* Detail view */}
      {selectedApproval && (
        <Card
          title="Approval Details"
          actions={
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedApproval(null)}
            >
              Close
            </Button>
          }
        >
          {(() => {
            const approval = approvals.find((a) => a.id === selectedApproval);
            if (!approval) return null;
            return (
              <div className="space-y-4 text-sm">
                <div>
                  <p className="text-muted text-xs mb-1">Parameters</p>
                  <div className="bg-border/20 rounded p-3 font-mono text-xs max-h-40 overflow-y-auto">
                    <pre>{JSON.stringify(approval.parameters, null, 2)}</pre>
                  </div>
                </div>

                {approval.status === "pending" && (
                  <Notice tone="warn">
                    This action requires your approval. Once approved, it will be
                    recorded in the audit log and executed immediately.
                  </Notice>
                )}
              </div>
            );
          })()}
        </Card>
      )}
    </CommandCenterLayout>
  );
}
