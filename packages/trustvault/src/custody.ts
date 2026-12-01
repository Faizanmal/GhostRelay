/**
 * Chain-of-custody history for an evidence file, keyed by its content address. Each custody step is a signed
 * ledger event (`evidence.custody.recorded`) on aggregate `evidence_item:<sha256>`. The history re-verifies each
 * step and flags breaks: a transfer whose next step is not by the named recipient, or steps after `sealed` other
 * than `verified`/`exported`. A clean history shows the recorded handling was consistent and signed; it cannot
 * prove that the physical item was handled as recorded.
 */
import { asText, type Kernel, type SignedEvent } from "@ghostrelay/kernel/core";
import type { CustodyAction } from "./events";
import { isAddress } from "./store";
import { TrustVaultError } from "./spec";

export interface CustodyInput {
  sha256: string;
  action: CustodyAction;
  to?: string | null;
  location?: string;
  manifestId?: string | null;
  note?: string;
}

/** Append a custody step. `from` is the current custodian per the existing history (null for the first step). */
export async function recordCustody(kernel: Kernel, input: CustodyInput): Promise<SignedEvent> {
  if (!isAddress(input.sha256))
    throw new TrustVaultError("ValidationError", "invalid evidence address");
  const history = custodyHistory(kernel, input.sha256);
  if (input.action === "transferred" && !input.to)
    throw new TrustVaultError("ValidationError", "a transfer needs a recipient");
  return kernel.append({
    type: "evidence.custody.recorded",
    aggregate: { type: "evidence_item", id: input.sha256 },
    payload: {
      sha256: input.sha256,
      action: input.action,
      from: history.custodian,
      to: input.to ?? null,
      location: input.location ?? "",
      manifestId: input.manifestId ?? null,
      note: input.note ?? "",
    },
  });
}

export interface CustodyStep {
  eventId: string;
  action: CustodyAction;
  actor: string;
  device: string;
  from: string | null;
  to: string | null;
  location: string;
  note: string;
  manifestId: string | null;
  /** Advisory device wall clock. Ordering comes from the ledger linearization, not this value. */
  wall: number;
  ledgerStatus: string;
  problems: string[];
}

export interface CustodyHistory {
  sha256: string;
  steps: CustodyStep[];
  custodian: string | null;
  sealed: boolean;
  breaks: number;
}

const AFTER_SEAL = new Set<CustodyAction>(["verified", "exported"]);

export function custodyFromEvents(sha256: string, events: readonly SignedEvent[]): CustodyHistory {
  const steps: CustodyStep[] = [];
  let custodian: string | null = null;
  let pendingRecipient: string | null = null;
  let sealed = false;
  for (const e of events) {
    if (e.header.type !== "evidence.custody.recorded" || asText(e.payload["sha256"]) !== sha256)
      continue;
    const action = asText(e.payload["action"]) as CustodyAction;
    const to = e.payload["to"] === null ? null : asText(e.payload["to"]);
    const problems: string[] = [];
    const actor = e.header.actor;
    if (pendingRecipient !== null && actor !== pendingRecipient)
      problems.push(
        `expected ${pendingRecipient} to receive the item, but ${actor} recorded the next step`,
      );
    if (pendingRecipient !== null && action !== "received")
      problems.push("a transfer must be followed by a receipt");
    if (sealed && !AFTER_SEAL.has(action))
      problems.push(`"${action}" recorded after the item was sealed`);
    if (
      custodian !== null &&
      pendingRecipient === null &&
      actor !== custodian &&
      action !== "verified"
    )
      problems.push(`${actor} acted on the item while ${custodian} held it`);
    pendingRecipient = null;
    if (action === "transferred") pendingRecipient = to;
    else if (
      action === "received" ||
      action === "collected" ||
      (custodian === null && action !== "verified")
    )
      custodian = actor;
    if (action === "sealed") sealed = true;
    steps.push({
      eventId: e.id,
      action,
      actor,
      device: e.header.dev,
      from: e.payload["from"] === null ? null : asText(e.payload["from"]),
      to,
      location: asText(e.payload["location"]),
      note: asText(e.payload["note"]),
      manifestId: e.payload["manifestId"] === null ? null : asText(e.payload["manifestId"]),
      wall: e.header.wall,
      ledgerStatus: "",
      problems,
    });
  }
  return {
    sha256,
    steps,
    custodian,
    sealed,
    breaks: steps.filter((s) => s.problems.length).length,
  };
}

export function custodyHistory(kernel: Kernel, sha256: string): CustodyHistory {
  const events = kernel
    .linearized()
    .filter((e) => e.header.agg.type === "evidence_item" && e.header.agg.id === sha256);
  const h = custodyFromEvents(sha256, events);
  for (const s of h.steps) {
    s.ledgerStatus = kernel.eventStatus(s.eventId);
    if (s.ledgerStatus === "SUSPECT")
      s.problems.push("recorded by a device whose removal was concurrent with this step");
  }
  h.breaks = h.steps.filter((s) => s.problems.length).length;
  return h;
}
