/**
 * Evidence manifests and evidence packages.
 *
 * A manifest is a signed list of what an evidence package contains: the subject, the content address (SHA-256) and
 * size of every file, the ids of every ledger event, and optionally the audit checkpoint the events are proven
 * against. `manifestId` = SHA-256 of the canonical unsigned manifest. The signature proves who assembled the
 * package and that nothing was added or removed afterwards. It does not prove that the recorded facts are true.
 */
import {
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  fromHex,
  sha256Hex,
  utf8,
  verifyEd25519,
  type SignedEvent,
  type Signer,
} from "@ghostrelay/kernel/core";
import { z } from "zod";
import type { Checkpoint } from "./audit";
import { LIMITS } from "./limits";
import { merkleRoot } from "./merkle";
import { TAGS, TrustVaultError } from "./spec";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const kid = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const ident = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const safeInt = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const ManifestItemSchema = z
  .object({
    sha256: hex64,
    size: z.number().int().min(1).max(LIMITS.maxItemBytes),
    mime: z
      .string()
      .regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
      .max(100),
    name: z.string().min(1).max(200),
  })
  .strict();

export const ManifestSchema = z
  .object({
    v: z.literal(1),
    typ: z.literal("evidence-manifest"),
    ws: ident,
    subject: z.object({ type: z.string().min(1).max(40), id: ident }).strict(),
    createdBy: z.object({ dev: kid, actor: ident }).strict(),
    createdAt: safeInt,
    /** Trust anchors claimed by the creator. Informational; verifiers should pin their own. */
    anchors: z.record(kid, ident),
    items: z.array(ManifestItemSchema).max(LIMITS.maxItems),
    events: z.array(hex64).max(LIMITS.maxEvents),
    eventsRoot: hex64,
    checkpoint: z.object({ root: hex64, size: safeInt }).strict().nullable(),
    manifestId: hex64,
    sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();

export type EvidenceManifest = z.infer<typeof ManifestSchema>;
export type ManifestItem = z.infer<typeof ManifestItemSchema>;

const CheckpointSchema = z
  .object({
    v: z.literal(1),
    typ: z.literal("audit-checkpoint"),
    ws: ident,
    size: safeInt,
    root: hex64,
    frontier: z.record(kid, z.object({ seq: safeInt, id: hex64 }).strict()),
    createdBy: kid,
    createdAt: safeInt,
    sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();

const ProofSchema = z
  .object({ index: safeInt, size: safeInt, path: z.array(hex64).max(64) })
  .strict();

export const PackageSchema = z
  .object({
    v: z.literal(1),
    typ: z.literal("evidence-package"),
    manifest: ManifestSchema,
    /** Events are verified individually by the verifier (kernel envelope rules), so only the shape is checked here. */
    events: z.array(z.unknown()).max(LIMITS.maxEvents),
    checkpoint: CheckpointSchema.nullable(),
    proofs: z.record(hex64, ProofSchema),
  })
  .strict();

export interface EvidencePackage {
  v: 1;
  typ: "evidence-package";
  manifest: EvidenceManifest;
  events: SignedEvent[];
  checkpoint: Checkpoint | null;
  proofs: Record<string, { index: number; size: number; path: string[] }>;
}

type ManifestBody = Omit<EvidenceManifest, "manifestId" | "sig">;

export function manifestIdOf(body: ManifestBody): string {
  return sha256Hex(utf8(canonicalJson(body)));
}

function manifestSigningBytes(manifestId: string): Uint8Array {
  return concatBytes(TAGS.manifest, fromHex(manifestId));
}

export function eventsRoot(ids: readonly string[]): string {
  return merkleRoot([...ids].sort().map((id) => fromHex(id)));
}

export async function signManifest(
  body: Omit<ManifestBody, "eventsRoot" | "events"> & { events: readonly string[] },
  signer: Signer,
): Promise<EvidenceManifest> {
  if (body.createdBy.dev !== signer.deviceId)
    throw new TrustVaultError("ValidationError", "manifest creator does not match the signer");
  const events = [...new Set(body.events)].sort();
  const full: ManifestBody = { ...body, events, eventsRoot: eventsRoot(events) };
  const manifestId = manifestIdOf(full);
  const sig = b64uEncode(await signer.sign(manifestSigningBytes(manifestId)));
  return { ...full, manifestId, sig };
}

export type ManifestCheck = { ok: true } | { ok: false; problems: string[] };

/** Recompute the manifest id and events root, then verify the creator's signature. */
export function verifyManifest(m: EvidenceManifest): ManifestCheck {
  const problems: string[] = [];
  const { manifestId, sig, ...body } = m;
  if (manifestIdOf(body) !== manifestId) problems.push("manifest id does not match its contents");
  if (eventsRoot(m.events) !== m.eventsRoot)
    problems.push("events root does not match the event list");
  const sorted = [...new Set(m.events)].sort();
  if (sorted.join() !== m.events.join()) problems.push("event list is not sorted and unique");
  let sigOk = false;
  try {
    sigOk = verifyEd25519(
      b64uDecode(m.createdBy.dev),
      manifestSigningBytes(manifestId),
      b64uDecode(sig),
    );
  } catch {
    sigOk = false;
  }
  if (!sigOk) problems.push("manifest signature does not verify");
  return problems.length ? { ok: false, problems } : { ok: true };
}

/** Parse untrusted package JSON text with size limits applied before parsing. */
export function parsePackage(text: string): EvidencePackage {
  if (text.length > LIMITS.maxPackageBytes)
    throw new TrustVaultError("LimitExceeded", "evidence package exceeds the size limit");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TrustVaultError("ValidationError", "evidence package is not valid JSON");
  }
  const parsed = PackageSchema.safeParse(raw);
  if (!parsed.success)
    throw new TrustVaultError(
      "ValidationError",
      `evidence package: ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".")} ${i.message}`)
        .join("; ")}`,
    );
  return parsed.data as unknown as EvidencePackage;
}
