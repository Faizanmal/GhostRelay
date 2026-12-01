/**
 * TrustVault (partial, EXPERIMENTAL): verification services over the Ghost Kernel ledger.
 *  - verified activity histories (every event's id hash, payload digest and Ed25519 signature re-checked)
 *  - evidence file integrity (SHA-256 against the signed `evidence.attached` record)
 *  - signed, self-contained evidence packs that verify offline
 *  - separation-of-duties checks for approvals
 * Not implemented: Merkle checkpoints, human-device attestation, key custody (see capability matrix).
 */
import {
  asText,
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  sha256Hex,
  verifyEd25519,
  verifyIntegrity,
  type CanonicalValue,
  type Kernel,
  type SignedEvent,
  type Signer,
} from "@ghostrelay/kernel/core";

const encoder = new TextEncoder();
export const TAG_EVIDENCE_PACK = encoder.encode("ghostrelay/evidence-pack/v1\0");

export interface VerifiedEvent {
  id: string;
  type: string;
  actor: string;
  dev: string;
  wall: number;
  lamport: number;
  payload: SignedEvent["payload"];
  signature: "verified" | "invalid";
  ledgerStatus: string;
  problem?: string;
}

/** Re-verify every selected event from scratch (not trusting that it was verified on ingest). */
export function verifiedHistory(
  kernel: Kernel,
  select: (e: SignedEvent) => boolean,
): { events: VerifiedEvent[]; ok: boolean } {
  const events = kernel
    .linearized()
    .filter(select)
    .map((e): VerifiedEvent => {
      const problem = verifyIntegrity(e);
      return {
        id: e.id,
        type: e.header.type,
        actor: e.header.actor,
        dev: e.header.dev,
        wall: e.header.wall,
        lamport: e.header.lamport,
        payload: e.payload,
        signature: problem ? "invalid" : "verified",
        ledgerStatus: kernel.eventStatus(e.id),
        ...(problem ? { problem: `${problem.problem}: ${problem.detail}` } : {}),
      };
    });
  return { events, ok: events.every((e) => e.signature === "verified") };
}

export function evidenceMatches(bytes: Uint8Array, sha256: string, size?: number): boolean {
  return sha256Hex(bytes) === sha256 && (size === undefined || bytes.length === size);
}

/** Separation of duties: the approver must be a different person than the one who did the work. */
export function separationOfDuties(
  approver: string,
  performers: readonly (string | null | undefined)[],
): { ok: boolean; reason?: string } {
  return performers.includes(approver)
    ? { ok: false, reason: "the approver performed or requested this work (separation of duties)" }
    : { ok: true };
}

export interface EvidencePack {
  v: 1;
  ws: string;
  subject: { type: string; id: string };
  createdBy: { dev: string; actor: string };
  createdAt: number;
  anchors: Record<string, string>;
  /** Events about the subject plus the admissions of every author device. */
  events: SignedEvent[];
  files: { sha256: string; size: number; name: string; mime: string }[];
  sig: string;
}

function packBytes(p: Omit<EvidencePack, "sig">): Uint8Array {
  return concatBytes(
    TAG_EVIDENCE_PACK,
    encoder.encode(canonicalJson(p as unknown as CanonicalValue)),
  );
}

export async function createEvidencePack(o: {
  kernel: Kernel;
  signer: Signer;
  actor: string;
  workspaceId: string;
  anchors: Record<string, string>;
  subject: { type: string; id: string };
  select: (e: SignedEvent) => boolean;
  now?: () => number;
}): Promise<EvidencePack> {
  const all = o.kernel.linearized();
  const events = all.filter(o.select);
  const authors = new Set(events.map((e) => e.header.dev));
  const admissions = all.filter(
    (e) =>
      (e.header.type === "workspace.device.admitted" && authors.has(asText(e.payload["device"]))) ||
      e.header.type === "workspace.created",
  );
  const byId = new Map([...admissions, ...events].map((e) => [e.id, e]));
  const files = events
    .filter((e) => e.header.type === "evidence.attached")
    .map((e) => ({
      sha256: asText(e.payload["sha256"]),
      size: Number(e.payload["size"]),
      name: asText(e.payload["name"]),
      mime: asText(e.payload["mime"]),
    }));
  const unsigned = {
    v: 1 as const,
    ws: o.workspaceId,
    subject: o.subject,
    createdBy: { dev: o.signer.deviceId, actor: o.actor },
    createdAt: Math.trunc((o.now ?? Date.now)()),
    anchors: o.anchors,
    events: [...byId.values()],
    files,
  };
  return { ...unsigned, sig: b64uEncode(await o.signer.sign(packBytes(unsigned))) };
}

/**
 * Offline verification of a pack: creator signature, every event's integrity and signature, workspace
 * binding, and that every author is an anchor or was admitted by an event in the pack. Optionally checks
 * file bytes. This is not a full causal authorization check (that needs the ledger).
 */
export function verifyEvidencePack(
  pack: EvidencePack,
  files: Record<string, Uint8Array> = {},
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const { sig, ...unsigned } = pack;
  let sigOk = false;
  try {
    sigOk = verifyEd25519(b64uDecode(pack.createdBy.dev), packBytes(unsigned), b64uDecode(sig));
  } catch {
    sigOk = false;
  }
  if (!sigOk) problems.push("pack signature does not verify");
  const admitted = new Set(Object.keys(pack.anchors));
  for (const e of pack.events)
    if (e.header.type === "workspace.device.admitted" && !verifyIntegrity(e))
      admitted.add(asText(e.payload["device"]));
  for (const e of pack.events) {
    const p = verifyIntegrity(e);
    if (p) problems.push(`event ${e.id.slice(0, 12)}: ${p.problem}`);
    if (e.header.ws !== pack.ws)
      problems.push(`event ${e.id.slice(0, 12)} belongs to another workspace`);
    if (!admitted.has(e.header.dev))
      problems.push(
        `event ${e.id.slice(0, 12)} was signed by a device the pack does not show as admitted`,
      );
  }
  for (const f of pack.files) {
    const bytes = files[f.sha256];
    if (bytes && !evidenceMatches(bytes, f.sha256, f.size))
      problems.push(`file ${f.name} does not match its recorded hash`);
  }
  return { ok: problems.length === 0, problems };
}
