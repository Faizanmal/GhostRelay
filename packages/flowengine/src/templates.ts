/** Workflow templates (R10). Every template compiles without errors (tested). */
import type { WorkflowGraphInput } from "./schema";

export interface Template {
  id: string;
  name: string;
  description: string;
  graph: WorkflowGraphInput;
}

const n = (
  id: string,
  type: string,
  label: string,
  x: number,
  y: number,
  config: Record<string, unknown>,
  retry?: { maxAttempts: number; backoffSeconds: number },
) => ({
  id,
  type: type as never,
  label,
  position: { x, y },
  config,
  ...(retry ? { retry } : {}),
});
const e = (source: string, sourcePort: string, target: string) => ({
  id: `${source}-${sourcePort}-${target}`,
  source,
  sourcePort,
  target,
});

export const EQUIPMENT_ANOMALY: Template = {
  id: "equipment-anomaly",
  name: "Equipment anomaly response",
  description:
    "A critical TwinForge alert creates an inspection task and an incident on the local ledger (offline), asks a supervisor to approve an AI investigation, and runs it when connectivity returns.",
  graph: {
    schemaVersion: 1,
    name: "Equipment anomaly response",
    description:
      "Threshold alert → inspection task → incident → approval → AI investigation (queued while offline) → notification.",
    nodes: [
      n("alert", "trigger.threshold", "Critical equipment alert", 0, 0, {
        severities: ["crit"],
        metric: null,
        entityIds: null,
        minValue: null,
        startOn: "author",
      }),
      n("context", "transform", "Collect context", 0, 120, {
        assign: {
          entity: { var: "trigger.payload.entityId" },
          summary: {
            concat: [
              { var: "trigger.payload.entityId" },
              ": ",
              { var: "trigger.payload.detail" },
              " (",
              { var: "trigger.payload.metric" },
              " = ",
              { str: [{ var: "trigger.payload.value" }] },
              ")",
            ],
          },
          simulated: { var: "trigger.payload.simulated" },
        },
      }),
      n("inspect", "task", "Create inspection task", 0, 240, {
        title: "Inspect {{vars.entity}} after alert",
        description:
          "Raised by FlowEngine from alert {{trigger.eventId}}: {{vars.summary}}. Telemetry simulated: {{vars.simulated}}.",
        priority: "high",
        assetIdVar: null,
      }),
      n("record", "incident", "Record incident", 0, 360, {
        title: "Anomaly on {{vars.entity}}",
        severity: 3,
        assetIdVar: null,
      }),
      n("approve", "approval", "Approve AI investigation", 0, 480, {
        prompt: "Send the alert context for {{vars.entity}} to the AI investigation service?",
        timeoutMinutes: 720,
      }),
      n(
        "investigate",
        "ai",
        "AI investigation",
        -160,
        620,
        {
          prompt:
            "Equipment alert: {{vars.summary}}. Inspection task and incident were opened. Suggest likely causes and checks.",
          locality: "cloud",
          maxTokens: 400,
        },
        { maxAttempts: 5, backoffSeconds: 10 },
      ),
      n("report", "notify", "Notify supervisor", -160, 760, {
        title: "AI investigation ready for {{vars.entity}}",
        body: "{{nodes.investigate.text}}",
        level: "warning",
      }),
      n("declined", "notify", "Note: investigation declined", 160, 620, {
        title: "AI investigation not run for {{vars.entity}}",
        body: "The supervisor declined or did not answer. The task and incident remain open.",
        level: "info",
      }),
      n("done", "end", "Done", -160, 880, { outcome: "completed", reason: "" }),
      n("done2", "end", "Done", 160, 760, {
        outcome: "completed",
        reason: "investigation declined",
      }),
    ],
    edges: [
      e("alert", "next", "context"),
      e("context", "next", "inspect"),
      e("inspect", "next", "record"),
      e("record", "next", "approve"),
      e("approve", "approved", "investigate"),
      e("approve", "rejected", "declined"),
      e("approve", "timeout", "declined"),
      e("investigate", "next", "report"),
      e("report", "next", "done"),
      e("declined", "next", "done2"),
    ],
    allowedOrigins: [],
    budgets: { maxSteps: 50 },
  },
};

export const INCIDENT_ESCALATION: Template = {
  id: "incident-escalation",
  name: "Severe incident escalation",
  description:
    "When a severity 4–5 incident is declared, notify locally, then (after approval) post it to an allowlisted webhook.",
  graph: {
    schemaVersion: 1,
    name: "Severe incident escalation",
    nodes: [
      n("declared", "trigger.event", "Incident declared", 0, 0, {
        eventType: "incident.declared",
        where: { ">=": [{ var: "event.payload.severity" }, 4] },
        startOn: "author",
      }),
      n("alert", "notify", "Local alert", 0, 120, {
        title: "Severity {{trigger.payload.severity}} incident: {{trigger.payload.title}}",
        body: "",
        level: "critical",
      }),
      n("ok", "approval", "Approve external escalation", 0, 240, {
        prompt: "Post incident {{trigger.aggregate}} to the on-call webhook?",
        timeoutMinutes: 60,
      }),
      n("post", "http", "Post to on-call webhook", 0, 360, {
        method: "POST",
        url: "https://oncall.example.org/hooks/ghostrelay",
        body: {
          obj: {
            incident: { var: "trigger.aggregate" },
            title: { var: "trigger.payload.title" },
            severity: { var: "trigger.payload.severity" },
          },
        },
        idempotency: "keyed",
        timeoutMs: 10_000,
      }),
      n("end", "end", "Done", 0, 480, { outcome: "completed", reason: "" }),
    ],
    edges: [
      e("declared", "next", "alert"),
      e("alert", "next", "ok"),
      e("ok", "approved", "post"),
      e("post", "next", "end"),
    ],
    allowedOrigins: ["https://oncall.example.org"],
  },
};

export const SHIFT_CHECK: Template = {
  id: "shift-check",
  name: "Scheduled safety walk",
  description: "Every 8 hours while this device's runtime is active, create a safety walk task.",
  graph: {
    schemaVersion: 1,
    name: "Scheduled safety walk",
    nodes: [
      n("every", "trigger.schedule", "Every 8 hours", 0, 0, { everyMinutes: 480 }),
      n("walk", "task", "Create safety walk task", 0, 120, {
        title: "Safety walk (slot {{trigger.slot}})",
        description: "Check emergency exits, extinguishers and walkways.",
        priority: "normal",
        assetIdVar: null,
      }),
      n("end", "end", "Done", 0, 240, { outcome: "completed", reason: "" }),
    ],
    edges: [e("every", "next", "walk"), e("walk", "next", "end")],
  },
};

export const MANUAL_CHECKLIST: Template = {
  id: "manual-lockout",
  name: "Manual lockout with cool-down",
  description:
    "Started by hand: records an incident, waits 15 minutes for cool-down, branches on severity, and creates a task.",
  graph: {
    schemaVersion: 1,
    name: "Manual lockout with cool-down",
    nodes: [
      n("start", "trigger.manual", "Start lockout", 0, 0, {
        note: 'Input: {"equipment": "DR-02", "severity": 4}',
      }),
      n("record", "incident", "Record lockout", 0, 120, {
        title: "Lockout of {{trigger.input.equipment}}",
        severity: 2,
        assetIdVar: null,
      }),
      n("cool", "delay", "Cool-down", 0, 240, { minutes: 15, untilExpr: null }),
      n("severe", "condition", "Severity ≥ 4?", 0, 360, {
        expr: { ">=": [{ coalesce: [{ int: [{ var: "trigger.input.severity" }] }, 0] }, 4] },
      }),
      n("urgent", "task", "Urgent repair task", -160, 480, {
        title: "Urgent repair of {{trigger.input.equipment}}",
        description: "",
        priority: "critical",
        assetIdVar: null,
      }),
      n("routine", "task", "Routine check task", 160, 480, {
        title: "Check {{trigger.input.equipment}}",
        description: "",
        priority: "normal",
        assetIdVar: null,
      }),
      n("end", "end", "Done", -160, 600, { outcome: "completed", reason: "" }),
      n("end2", "end", "Done", 160, 600, { outcome: "completed", reason: "" }),
    ],
    edges: [
      e("start", "next", "record"),
      e("record", "next", "cool"),
      e("cool", "next", "severe"),
      e("severe", "true", "urgent"),
      e("severe", "false", "routine"),
      e("urgent", "next", "end"),
      e("routine", "next", "end2"),
    ],
  },
};

export const PROCEDURE_LOOKUP: Template = {
  id: "procedure-lookup",
  name: "Repair with procedure lookup",
  description:
    "Started by hand: searches the collections downloaded to this device for the isolation procedure and puts the cited passage in the repair task. Works offline.",
  graph: {
    schemaVersion: 1,
    name: "Repair with procedure lookup",
    nodes: [
      n("start", "trigger.manual", "Start repair", 0, 0, {
        note: 'Input: {"equipment": "P-101"}',
      }),
      n("lookup", "knowledge", "Find isolation procedure", 0, 120, {
        query: "isolation lockout procedure {{trigger.input.equipment}}",
        source: "offline",
        collection: null,
        limit: 2,
        requireAnswer: false,
      }),
      n("withproc", "task", "Repair task with procedure", -160, 240, {
        title: "Repair {{trigger.input.equipment}}",
        description:
          "Follow: {{nodes.lookup.passages.0.title}} ({{nodes.lookup.passages.0.ref}}). Document text is for reference; verify on site.",
        priority: "high",
        assetIdVar: null,
      }),
      n("noproc", "task", "Repair task, no procedure found", 160, 240, {
        title: "Repair {{trigger.input.equipment}} (no procedure on this device)",
        description:
          "No matching procedure was found offline. Contact the supervisor before isolating.",
        priority: "high",
        assetIdVar: null,
      }),
      n("end", "end", "Done", -160, 360, { outcome: "completed", reason: "" }),
      n("end2", "end", "Done", 160, 360, { outcome: "completed", reason: "" }),
    ],
    edges: [
      e("start", "next", "lookup"),
      e("lookup", "found", "withproc"),
      e("lookup", "notfound", "noproc"),
      e("withproc", "next", "end"),
      e("noproc", "next", "end2"),
    ],
  },
};

export const TEMPLATES: readonly Template[] = [
  EQUIPMENT_ANOMALY,
  INCIDENT_ESCALATION,
  SHIFT_CHECK,
  MANUAL_CHECKLIST,
  PROCEDURE_LOOKUP,
];
