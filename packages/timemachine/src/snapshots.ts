/**
 * Snapshot management (requirements R8). A snapshot is a named, local record of a cut and the state hash it
 * produced. It stores no state: opening one recomputes the state from the ledger and compares hashes, so a
 * snapshot can never show stale or forged data. Snapshots are derived data, not ledger facts.
 */
import { z } from "zod";
import { canonicalJson, sha256Hex, type CanonicalValue } from "@ghostrelay/kernel/core";
import type { Cut, SuspectPolicy } from "./cut";
import type { Replayer } from "./replay";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const axis = z.enum(["causal", "occurred", "observed", "received"]);
const source = z.string().regex(/^(wall|payload\.[A-Za-z0-9_]+)$/);

export const CutSchema: z.ZodType<Cut> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("causal"), ids: z.array(hex64).min(1).max(256) }).strict(),
  z.object({ kind: z.literal("position"), k: z.number().int().min(0) }).strict(),
  z
    .object({
      kind: z.literal("axis"),
      axis,
      k: z.number().int().min(0),
      source: source.optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal("occurred"), t: z.number().int().min(0), source: source.optional() })
    .strict(),
  z.object({ kind: z.literal("received"), t: z.number().int().min(0) }).strict(),
]) as unknown as z.ZodType<Cut>;

export const SnapshotSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
    name: z.string().trim().min(1).max(120),
    note: z.string().max(2000),
    cut: CutSchema,
    suspect: z.enum(["exclude", "include"]),
    createdAt: z.number().int().min(0),
    stateHash: hex64,
    eventCount: z.number().int().min(0),
    foldedCount: z.number().int().min(0),
    projectorSignature: z.string().max(2000),
  })
  .strict();

export interface SnapshotRecord {
  id: string;
  name: string;
  note: string;
  cut: Cut;
  suspect: SuspectPolicy;
  createdAt: number;
  stateHash: string;
  eventCount: number;
  foldedCount: number;
  projectorSignature: string;
}

export function createSnapshot(
  replayer: Replayer,
  input: { id: string; name: string; note?: string; cut: Cut; suspect?: SuspectPolicy; at: number },
): SnapshotRecord {
  const suspect = input.suspect ?? "exclude";
  // Cold fold: a snapshot is a claim about history, so it never depends on the checkpoint cache.
  const state = replayer.stateFromScratch(input.cut, suspect);
  return SnapshotSchema.parse({
    id: input.id,
    name: input.name,
    note: input.note ?? "",
    cut: input.cut,
    suspect,
    createdAt: Math.max(0, Math.trunc(input.at)),
    stateHash: state.stateHash(),
    eventCount: state.meta.eventCount,
    foldedCount: state.meta.foldedCount,
    projectorSignature: replayer.signature,
  });
}

export type SnapshotVerdict =
  | { ok: true; currentHash: string }
  | {
      ok: false;
      reason: "projector-changed" | "state-changed" | "unknown-event";
      detail: string;
      currentHash: string | null;
    };

/** Recompute a snapshot's state from the ledger and report whether it still matches. */
export function verifySnapshot(replayer: Replayer, snap: SnapshotRecord): SnapshotVerdict {
  if (snap.projectorSignature !== replayer.signature) {
    return {
      ok: false,
      reason: "projector-changed",
      detail: `recorded with ${snap.projectorSignature}, now ${replayer.signature}`,
      currentHash: null,
    };
  }
  let state;
  try {
    state = replayer.stateFromScratch(snap.cut, snap.suspect);
  } catch (e) {
    return {
      ok: false,
      reason: "unknown-event",
      detail: e instanceof Error ? e.message : String(e),
      currentHash: null,
    };
  }
  const currentHash = state.stateHash();
  if (currentHash === snap.stateHash) return { ok: true, currentHash };
  return {
    ok: false,
    reason: "state-changed",
    detail:
      snap.cut.kind === "causal" || snap.cut.kind === "received"
        ? "this cut should be stable: the ledger or a projector changed unexpectedly"
        : "this cut kind is not stable under late events; events that arrived since changed it",
    currentHash,
  };
}

/** Stable content id for a cut, used in session records. */
export function cutDigest(cut: Cut): string {
  return sha256Hex(new TextEncoder().encode(canonicalJson(cut as unknown as CanonicalValue)));
}
