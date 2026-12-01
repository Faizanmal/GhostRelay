/**
 * Tamper-evident audit histories.
 *
 * Every device's events form a hash chain (`prev` = id of the previous event, `seq` contiguous from 1), and every
 * event id is the SHA-256 of its header, which commits to the payload digest. `auditEvents` re-verifies all of it
 * from the raw records, so editing, deleting or re-ordering stored events is detected.
 *
 * Checkpoints add a signed commitment: an RFC 6962 Merkle root over the sorted ids of every event in a causal cut
 * (per-device frontier). A later checkpoint is consistent with an earlier one only if every earlier chain head is
 * still on the later chain. This makes rewriting or truncating history detectable by anyone who kept an older
 * checkpoint. It does not make local storage immutable: a node holder can delete its own database. The
 * checkpoint lets others prove what existed.
 */
import {
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  fromHex,
  toHex,
  utf8,
  verifyEd25519,
  verifyIntegrity,
  type SignedEvent,
  type Signer,
} from "@ghostrelay/kernel/core";
import { inclusionProof, merkleRoot, verifyInclusion, type InclusionProof } from "./merkle";
import { TAGS } from "./spec";

export interface ChainReport {
  dev: string;
  length: number;
  headSeq: number;
  headId: string;
  /** Sequence numbers with no event (deleted or never received). */
  gaps: number[];
  /** Sequence numbers whose `prev` does not equal the id of the event before it. */
  brokenLinks: number[];
  /** Sequence numbers with more than one distinct event (equivocation). */
  forks: number[];
}

export interface AuditReport {
  ok: boolean;
  events: number;
  verified: number;
  failures: { id: string; problem: string }[];
  chains: ChainReport[];
  foreignWorkspace: string[];
}

/** Verify every event from scratch and check per-device chain linkage. */
export function auditEvents(workspaceId: string, events: readonly unknown[]): AuditReport {
  const failures: { id: string; problem: string }[] = [];
  const foreign: string[] = [];
  const byDev = new Map<string, Map<number, SignedEvent[]>>();
  let verified = 0;
  for (const raw of events) {
    const p = verifyIntegrity(raw);
    const rawId = (raw as { id?: unknown } | null)?.id;
    const claimed = typeof rawId === "string" ? rawId : "?";
    if (p) {
      failures.push({ id: claimed, problem: `${p.problem}: ${p.detail}` });
      continue;
    }
    const e = raw as SignedEvent;
    if (e.header.ws !== workspaceId) {
      foreign.push(e.id);
      continue;
    }
    verified++;
    const slots = byDev.get(e.header.dev) ?? new Map<number, SignedEvent[]>();
    const list = slots.get(e.header.seq) ?? [];
    if (!list.some((x) => x.id === e.id)) list.push(e);
    slots.set(e.header.seq, list);
    byDev.set(e.header.dev, slots);
  }
  const chains: ChainReport[] = [];
  for (const [dev, slots] of [...byDev].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const headSeq = Math.max(...slots.keys());
    const gaps: number[] = [];
    const broken: number[] = [];
    const forks: number[] = [];
    for (let seq = 1; seq <= headSeq; seq++) {
      const here = slots.get(seq);
      if (!here) {
        gaps.push(seq);
        continue;
      }
      if (here.length > 1) forks.push(seq);
      const before = slots.get(seq - 1);
      for (const e of here) {
        const linked =
          seq === 1
            ? e.header.prev === null
            : (before?.some((b) => b.id === e.header.prev) ?? true);
        if (!linked) broken.push(seq);
      }
    }
    const head = slots.get(headSeq)?.[0];
    chains.push({
      dev,
      length: [...slots.values()].reduce((n, l) => n + l.length, 0),
      headSeq,
      headId: head?.id ?? "",
      gaps,
      brokenLinks: [...new Set(broken)],
      forks,
    });
  }
  const ok =
    failures.length === 0 &&
    foreign.length === 0 &&
    chains.every((c) => !c.gaps.length && !c.brokenLinks.length && !c.forks.length);
  return { ok, events: events.length, verified, failures, chains, foreignWorkspace: foreign };
}

// ------------------------------------------------------------------ checkpoints

export interface Checkpoint {
  v: 1;
  typ: "audit-checkpoint";
  ws: string;
  /** Number of events in the cut. */
  size: number;
  /** RFC 6962 root over the cut's event ids (raw 32-byte ids, sorted ascending). */
  root: string;
  /** Per-device head of the cut. */
  frontier: Record<string, { seq: number; id: string }>;
  createdBy: string;
  /** Advisory wall clock (ms). Never used for validity. */
  createdAt: number;
  sig: string;
}

type Unsigned = Omit<Checkpoint, "sig">;

function checkpointBytes(c: Unsigned): Uint8Array {
  return concatBytes(TAGS.checkpoint, utf8(canonicalJson(c)));
}

/** Events in the cut defined by `frontier`: for each device, its chain from the head back to seq 1. */
export function cutOf(
  events: readonly SignedEvent[],
  frontier: Readonly<Record<string, { seq: number; id: string }>>,
): SignedEvent[] | null {
  const byId = new Map(events.map((e) => [e.id, e]));
  const out: SignedEvent[] = [];
  for (const [dev, head] of Object.entries(frontier)) {
    let id: string | null = head.id;
    let expected = head.seq;
    while (id !== null) {
      const e = byId.get(id);
      if (e?.header.dev !== dev || e.header.seq !== expected) return null;
      out.push(e);
      id = e.header.prev;
      expected--;
    }
    if (expected !== 0) return null;
  }
  return out;
}

function leaves(cut: readonly SignedEvent[]): Uint8Array[] {
  return cut
    .map((e) => e.id)
    .sort()
    .map((id) => fromHex(id));
}

export function frontierOf(
  events: readonly SignedEvent[],
): Record<string, { seq: number; id: string }> {
  const out: Record<string, { seq: number; id: string }> = {};
  for (const e of events) {
    const cur = out[e.header.dev];
    if (!cur || cur.seq < e.header.seq) out[e.header.dev] = { seq: e.header.seq, id: e.id };
  }
  return out;
}

export async function createCheckpoint(o: {
  workspaceId: string;
  events: readonly SignedEvent[];
  signer: Signer;
  now?: () => number;
}): Promise<Checkpoint> {
  const frontier = frontierOf(o.events);
  const cut = cutOf(o.events, frontier);
  if (!cut) throw new Error("events do not form complete chains; audit the ledger first");
  const unsigned: Unsigned = {
    v: 1,
    typ: "audit-checkpoint",
    ws: o.workspaceId,
    size: cut.length,
    root: merkleRoot(leaves(cut)),
    frontier,
    createdBy: o.signer.deviceId,
    createdAt: Math.trunc((o.now ?? Date.now)()),
  };
  return { ...unsigned, sig: b64uEncode(await o.signer.sign(checkpointBytes(unsigned))) };
}

export function verifyCheckpointSignature(c: Checkpoint): boolean {
  const { sig, ...unsigned } = c;
  try {
    return verifyEd25519(b64uDecode(c.createdBy), checkpointBytes(unsigned), b64uDecode(sig));
  } catch {
    return false;
  }
}

/** Recompute the cut from `events` and check it matches the checkpoint's size and root. */
export function verifyCheckpointAgainst(c: Checkpoint, events: readonly SignedEvent[]): boolean {
  const cut = cutOf(events, c.frontier);
  return !!cut && cut.length === c.size && merkleRoot(leaves(cut)) === c.root;
}

export function proveInclusion(
  c: Checkpoint,
  events: readonly SignedEvent[],
  eventId: string,
): InclusionProof | null {
  const cut = cutOf(events, c.frontier);
  if (!cut) return null;
  const ls = leaves(cut);
  const index = ls.findIndex((l) => toHex(l) === eventId);
  return index < 0 ? null : inclusionProof(ls, index);
}

export function verifyEventInclusion(
  c: Checkpoint,
  eventId: string,
  proof: InclusionProof,
): boolean {
  if (proof.size !== c.size || !/^[0-9a-f]{64}$/.test(eventId)) return false;
  return verifyInclusion(fromHex(eventId), proof, c.root);
}

export type Consistency =
  | { state: "consistent" }
  | { state: "inconsistent"; reason: string }
  | { state: "unknown"; reason: string };

/**
 * Is `newer` an extension of `older`? Requires every device head of `older` to lie on the same device's chain in
 * `newer`. `events` must contain the newer chains (walked through `prev`).
 */
export function checkpointConsistency(
  older: Checkpoint,
  newer: Checkpoint,
  events: readonly SignedEvent[],
): Consistency {
  if (older.ws !== newer.ws) return { state: "inconsistent", reason: "different workspaces" };
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const [dev, head] of Object.entries(older.frontier)) {
    const later = newer.frontier[dev];
    if (!later || later.seq < head.seq)
      return {
        state: "inconsistent",
        reason: `device ${dev.slice(0, 8)} history was truncated (seq ${String(head.seq)} → ${later ? String(later.seq) : "absent"})`,
      };
    let id: string | null = later.id;
    for (let seq = later.seq; seq > head.seq; seq--) {
      const e: SignedEvent | undefined = id ? byId.get(id) : undefined;
      if (!e) return { state: "unknown", reason: `missing event on chain ${dev.slice(0, 8)}` };
      id = e.header.prev;
    }
    if (id !== head.id)
      return {
        state: "inconsistent",
        reason: `device ${dev.slice(0, 8)} chain was rewritten at or before seq ${String(head.seq)}`,
      };
  }
  if (newer.size < older.size)
    return { state: "inconsistent", reason: "newer checkpoint covers fewer events" };
  return { state: "consistent" };
}
