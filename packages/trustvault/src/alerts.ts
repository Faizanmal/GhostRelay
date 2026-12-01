/**
 * Security alerting. `detectAlerts` inspects a local ledger (and optionally the evidence store and a previously
 * trusted checkpoint) for conditions that need a human. `raiseAlerts` records new ones as signed
 * `security.alert.raised` events. Alert ids are deterministic (hash of kind and subject), so repeated scans and
 * concurrent scans on different nodes converge on the same alert; duplicates from a partition fold into one.
 * Alerts are advisory. Nothing here blocks, deletes or revokes automatically: those are consequential actions
 * that need human approval (AGENTS.md rule 14).
 */
import { asText, sha256Hex, utf8, type Kernel, type SignedEvent } from "@ghostrelay/kernel/core";
import { checkpointConsistency, type Checkpoint } from "./audit";
import { custodyHistory } from "./custody";
import { reconcileRevocations } from "./devices";
import type { AlertKind } from "./events";
import type { EvidenceStore } from "./store";

export type Severity = "info" | "warning" | "critical";

export interface AlertCandidate {
  alertId: string;
  kind: AlertKind;
  severity: Severity;
  subject: string;
  summary: string;
  evidence: string[];
}

export function alertId(kind: AlertKind, subject: string): string {
  return `al-${sha256Hex(utf8(`${kind}\n${subject}`)).slice(0, 32)}`;
}

function candidate(
  kind: AlertKind,
  severity: Severity,
  subject: string,
  summary: string,
  evidence: string[],
): AlertCandidate {
  return {
    alertId: alertId(kind, subject),
    kind,
    severity,
    subject: subject.slice(0, 200),
    summary: summary.slice(0, 500),
    evidence: evidence.slice(0, 50).map((e) => e.slice(0, 200)),
  };
}

export interface DetectOptions {
  store?: EvidenceStore;
  /** A checkpoint this node trusted earlier; the current ledger must extend it. */
  trustedCheckpoint?: Checkpoint;
  currentCheckpoint?: Checkpoint;
}

export async function detectAlerts(
  kernel: Kernel,
  o: DetectOptions = {},
): Promise<AlertCandidate[]> {
  const out: AlertCandidate[] = [];
  const status = kernel.status();
  const events = kernel.linearized();

  for (const c of reconcileRevocations(kernel)) {
    if (!c.concurrent.length) continue;
    out.push(
      candidate(
        "revoked-device-activity",
        "critical",
        c.removalId,
        `${String(c.concurrent.length)} events by removed device ${c.device.slice(0, 8)} (${c.actor}) were concurrent with its removal and are excluded from read models; review ${c.affectedAggregates.join(", ")}`,
        c.concurrent.map((x) => x.id),
      ),
    );
  }
  for (const dev of status.equivocatingDevices)
    out.push(
      candidate(
        "equivocation",
        "critical",
        dev,
        `device ${dev.slice(0, 8)} signed two different events with the same sequence number; its later events are SUSPECT`,
        [dev],
      ),
    );
  if (status.quarantined > 0)
    out.push(
      candidate(
        "quarantined-events",
        status.quarantined >= 10 ? "warning" : "info",
        `quarantined:${String(status.quarantined)}`,
        `${String(status.quarantined)} received events were rejected (bad signature, unauthorized signer, wrong workspace or malformed)`,
        [],
      ),
    );

  const addresses = new Set<string>();
  for (const e of events) {
    const sha = asText(e.payload["sha256"]);
    if (/^[0-9a-f]{64}$/.test(sha)) addresses.add(sha);
  }
  if (o.store) {
    for (const entry of await o.store.audit())
      if (entry.state === "corrupt")
        out.push(
          candidate(
            "evidence-mismatch",
            "critical",
            entry.address,
            `stored evidence ${entry.address.slice(0, 12)} no longer matches its hash`,
            [entry.address],
          ),
        );
    const missing: string[] = [];
    for (const a of addresses) if (!(await o.store.has(a))) missing.push(a);
    if (missing.length)
      out.push(
        candidate(
          "evidence-missing",
          "info",
          `missing:${sha256Hex(utf8(missing.sort().join()))}`,
          `${String(missing.length)} evidence files recorded in the ledger are not stored on this node (not yet synced, or deleted)`,
          missing,
        ),
      );
  }
  for (const sha of [...addresses].sort()) {
    const h = custodyHistory(kernel, sha);
    if (h.breaks)
      out.push(
        candidate(
          "custody-break",
          "warning",
          `${sha}:${String(h.steps.length)}`,
          `custody history of ${sha.slice(0, 12)} has ${String(h.breaks)} inconsistent steps`,
          h.steps.filter((s) => s.problems.length).map((s) => s.eventId),
        ),
      );
  }
  if (o.trustedCheckpoint && o.currentCheckpoint) {
    const c = checkpointConsistency(o.trustedCheckpoint, o.currentCheckpoint, events);
    if (c.state === "inconsistent")
      out.push(
        candidate(
          "checkpoint-rollback",
          "critical",
          `${o.trustedCheckpoint.root}:${o.currentCheckpoint.root}`,
          `ledger does not extend the trusted checkpoint: ${c.reason}`,
          [o.trustedCheckpoint.root, o.currentCheckpoint.root],
        ),
      );
  }
  return out;
}

/** Record alerts that are not already in the ledger. Returns the events appended. */
export async function raiseAlerts(
  kernel: Kernel,
  candidates: readonly AlertCandidate[],
): Promise<SignedEvent[]> {
  const known = new Set(
    kernel
      .linearized()
      .filter((e) => e.header.type === "security.alert.raised")
      .map((e) => e.header.agg.id),
  );
  const out: SignedEvent[] = [];
  for (const c of candidates) {
    if (known.has(c.alertId)) continue;
    known.add(c.alertId);
    out.push(
      await kernel.append({
        type: "security.alert.raised",
        aggregate: { type: "security_alert", id: c.alertId },
        payload: {
          kind: c.kind,
          severity: c.severity,
          subject: c.subject,
          summary: c.summary,
          evidence: c.evidence,
        },
      }),
    );
  }
  return out;
}

export function acknowledgeAlert(
  kernel: Kernel,
  id: string,
  resolution: "investigating" | "resolved" | "false-positive",
  note = "",
): Promise<SignedEvent> {
  return kernel.append({
    type: "security.alert.acknowledged",
    aggregate: { type: "security_alert", id },
    payload: { resolution, note },
  });
}

export interface SecurityAlert {
  id: string;
  kind: AlertKind;
  severity: Severity;
  subject: string;
  summary: string;
  evidence: string[];
  raisedBy: string;
  raisedEvent: string;
  /** Number of nodes that raised it independently (concurrent scans). */
  raisedCount: number;
  status: "open" | "investigating" | "resolved" | "false-positive";
  history: { actor: string; resolution: string; note: string; eventId: string }[];
  ledgerStatus: string;
}

/** Fold alert events in linearization order (rebuildable read model). */
export function listAlerts(kernel: Kernel): SecurityAlert[] {
  const alerts = new Map<string, SecurityAlert>();
  for (const e of kernel.linearized()) {
    if (e.header.agg.type !== "security_alert") continue;
    const id = e.header.agg.id;
    const cur = alerts.get(id);
    if (e.header.type === "security.alert.raised") {
      if (cur) {
        cur.raisedCount++;
        continue;
      }
      alerts.set(id, {
        id,
        kind: asText(e.payload["kind"]) as AlertKind,
        severity: asText(e.payload["severity"]) as Severity,
        subject: asText(e.payload["subject"]),
        summary: asText(e.payload["summary"]),
        evidence: Array.isArray(e.payload["evidence"])
          ? e.payload["evidence"].map((x) => asText(x))
          : [],
        raisedBy: e.header.actor,
        raisedEvent: e.id,
        raisedCount: 1,
        status: "open",
        history: [],
        ledgerStatus: kernel.eventStatus(e.id),
      });
    } else if (e.header.type === "security.alert.acknowledged" && cur) {
      const resolution = asText(e.payload["resolution"]) as SecurityAlert["status"];
      cur.status = resolution;
      cur.history.push({
        actor: e.header.actor,
        resolution,
        note: asText(e.payload["note"]),
        eventId: e.id,
      });
    }
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return [...alerts.values()].sort(
    (a, b) =>
      Number(a.status !== "open") - Number(b.status !== "open") ||
      rank[a.severity] - rank[b.severity],
  );
}
