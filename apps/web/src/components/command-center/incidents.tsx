"use client";

import { Card, Button, Badge, Notice } from "@/components/ui";
import { CommandCenterLayout } from "./layout";
import React, { useEffect, useState } from "react";

/**
 * Incidents Screen
 *
 * View active incidents with conflict resolution,
 * impact analysis, and suggested actions
 */

interface Incident {
  id: string;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "resolving" | "resolved";
  nodeIds: string[];
  affectedAssets: number;
  detectedAt: string;
  lastUpdated: string;
  rootCause?: string;
  suggestedAction?: string;
}

export function IncidentsScreen() {
  const [incidents, setIncidents] = useState<Incident[]>([
    {
      id: "inc-001",
      title: "High CPU usage on prod-site-b-primary",
      severity: "high",
      status: "investigating",
      nodeIds: ["node-prod-b1"],
      affectedAssets: 8,
      detectedAt: "34 minutes ago",
      lastUpdated: "2 minutes ago",
      rootCause: "Inference model evaluation triggered by GhostMind",
      suggestedAction: "Monitor for completion or cancel inference job",
    },
    {
      id: "inc-002",
      title: "Network partition between site-a and site-b",
      severity: "critical",
      status: "open",
      nodeIds: ["node-prod-a1", "node-prod-b1"],
      affectedAssets: 15,
      detectedAt: "12 minutes ago",
      lastUpdated: "1 minute ago",
      rootCause: "Network link failure detected",
      suggestedAction: "Check network configuration and reconnect sites",
    },
    {
      id: "inc-003",
      title: "Conflict resolution pending on asset-003",
      severity: "medium",
      status: "resolving",
      nodeIds: ["node-prod-a1", "node-prod-a2"],
      affectedAssets: 1,
      detectedAt: "5 hours ago",
      lastUpdated: "15 minutes ago",
      rootCause: "Concurrent edits from offline nodes",
      suggestedAction: "Review conflicting changes and select authoritative version",
    },
  ]);

  const [selectedIncident, setSelectedIncident] = useState<string | null>(null);

  // The detail card renders below the list; bring it into view when it opens.

  useEffect(() => {
    if (selectedIncident) document.getElementById("cc-detail")?.scrollIntoView({ block: "start" });
  }, [selectedIncident]);

  const severityBadge = (severity: Incident["severity"]) => {
    const tones = {
      critical: "bad",
      high: "warn",
      medium: "warn",
      low: "info",
    };
    return tones[severity];
  };

  const severityIcon = (severity: Incident["severity"]) => {
    const icons = {
      critical: "🔴",
      high: "🟠",
      medium: "🟡",
      low: "🔵",
    };
    return icons[severity];
  };

  const handleResolve = (incidentId: string) => {
    setIncidents((prev) =>
      prev.map((inc) => (inc.id === incidentId ? { ...inc, status: "resolved" } : inc)),
    );
  };

  return (
    <CommandCenterLayout
      title="Incidents"
      subtitle="Active incidents requiring attention"
      simulated
    >
      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        {[
          {
            label: "Critical",
            count: incidents.filter((i) => i.severity === "critical").length,
            color: "bad",
          },
          {
            label: "High",
            count: incidents.filter((i) => i.severity === "high").length,
            color: "warn",
          },
          {
            label: "Open",
            count: incidents.filter((i) => i.status === "open").length,
            color: "warn",
          },
          {
            label: "All",
            count: incidents.length,
            color: "info",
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

      {/* Incidents list */}
      <div className="space-y-4">
        {incidents.map((incident) => (
          <Card
            key={incident.id}
            title={
              <div className="flex items-center gap-2">
                <span>{severityIcon(incident.severity)}</span>
                <span>{incident.title}</span>
              </div>
            }
            actions={<Badge tone={incident.status}>{incident.status}</Badge>}
          >
            <div className="space-y-3">
              {/* Summary row */}
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <p className="text-muted text-xs">Severity</p>
                  <Badge tone={severityBadge(incident.severity)}>{incident.severity}</Badge>
                </div>
                <div>
                  <p className="text-muted text-xs">Affected Assets</p>
                  <p className="font-semibold">{incident.affectedAssets}</p>
                </div>
                <div>
                  <p className="text-muted text-xs">Last Updated</p>
                  <p className="text-xs">{incident.lastUpdated}</p>
                </div>
              </div>

              {/* Context */}
              {incident.rootCause && (
                <Notice tone={incident.severity === "critical" ? "error" : "warn"}>
                  <p className="text-xs">
                    <strong>Root Cause:</strong> {incident.rootCause}
                  </p>
                </Notice>
              )}

              {/* Suggested action */}
              {incident.suggestedAction && (
                <div className="bg-accent/5 border border-accent/20 rounded-md p-3">
                  <p className="text-xs text-muted mb-2">Suggested Action</p>
                  <p className="text-sm mb-3">{incident.suggestedAction}</p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setSelectedIncident(incident.id);
                      }}
                    >
                      Review Details
                    </Button>
                    {incident.status === "resolving" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleResolve(incident.id)}
                      >
                        Mark Resolved
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Nodes involved */}
              <div>
                <p className="text-xs text-muted mb-1">Nodes Involved</p>
                <div className="flex flex-wrap gap-1">
                  {incident.nodeIds.map((nodeId) => (
                    <Badge key={nodeId} tone="info">
                      {nodeId}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Detail view */}
      <div id="cc-detail" className="scroll-mt-4" />
      {selectedIncident && (
        <Card
          title="Incident Details"
          actions={
            <Button variant="ghost" size="sm" onClick={() => setSelectedIncident(null)}>
              Close
            </Button>
          }
        >
          {(() => {
            const incident = incidents.find((i) => i.id === selectedIncident);
            if (!incident) return null;
            return (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-muted text-xs">Detected At</p>
                    <p>{incident.detectedAt}</p>
                  </div>
                  <div>
                    <p className="text-muted text-xs">Status</p>
                    <p className="capitalize">{incident.status}</p>
                  </div>
                </div>

                <Notice tone={incident.severity === "critical" ? "error" : "warn"}>
                  <p>
                    This is a <strong>{incident.severity}</strong> incident affecting{" "}
                    <strong>{incident.affectedAssets}</strong> assets
                  </p>
                </Notice>

                <div className="pt-2">
                  <p className="text-muted text-xs mb-1">Timeline</p>
                  <ul className="space-y-1 text-xs">
                    <li>
                      <span className="text-muted">Detected:</span> {incident.detectedAt}
                    </li>
                    <li>
                      <span className="text-muted">Last Update:</span> {incident.lastUpdated}
                    </li>
                  </ul>
                </div>
              </div>
            );
          })()}
        </Card>
      )}
    </CommandCenterLayout>
  );
}
