/**
 * Builds an evidence package from a local ledger: the selected events, the events a verifier needs to establish
 * trust (workspace creation, admissions, removals, rotations), witness paths proving which events of a removed
 * device predate its removal, custody records for the files, a signed checkpoint with inclusion proofs, and a
 * signed manifest.
 */
import { asText, type Kernel, type SignedEvent, type Signer } from "@ghostrelay/kernel/core";
import { createCheckpoint, proveInclusion } from "./audit";
import { LIMITS } from "./limits";
import { signManifest, type EvidencePackage, type ManifestItem } from "./manifest";
import { TrustVaultError } from "./spec";
import type { EvidenceStore } from "./store";

const TRUST_TYPES = new Set([
  "workspace.created",
  "workspace.device.admitted",
  "workspace.device.removed",
  "trust.key.rotated",
]);

/**
 * Events on a path from `removal` to the highest event of `device` in its causal past, plus that device's chain
 * down to `lowestSeq`. Lets an offline verifier prove those events predate the removal.
 */
function witnessPath(
  byId: ReadonlyMap<string, SignedEvent>,
  removal: SignedEvent,
  device: string,
  lowestSeq: number,
): SignedEvent[] {
  const parent = new Map<string, string>();
  const queue = [removal.id];
  let best: SignedEvent | null = null;
  // Breadth-first search; the queue grows while it is walked.
  let next = 0;
  while (next < queue.length) {
    const e = byId.get(queue[next++] ?? "");
    if (!e) continue;
    if (e.header.dev === device && (!best || e.header.seq > best.header.seq)) best = e;
    for (const p of [e.header.prev, ...e.header.deps]) {
      if (p && !parent.has(p) && p !== removal.id) {
        parent.set(p, e.id);
        queue.push(p);
      }
    }
  }
  if (!best) return [];
  const out: SignedEvent[] = [];
  for (let id: string | undefined = best.id; id && id !== removal.id; id = parent.get(id)) {
    const e = byId.get(id);
    if (e) out.push(e);
  }
  for (let e: SignedEvent | undefined = best; e && e.header.seq >= lowestSeq;) {
    out.push(e);
    e = e.header.prev ? byId.get(e.header.prev) : undefined;
  }
  return out;
}

/** Record in the ledger that a manifest was issued, so later audits can list every export. */
export function recordManifest(
  kernel: Kernel,
  manifest: EvidencePackage["manifest"],
): Promise<SignedEvent> {
  return kernel.append({
    type: "evidence.manifest.recorded",
    aggregate: { type: "evidence_manifest", id: manifest.manifestId },
    payload: {
      manifestId: manifest.manifestId,
      subject: manifest.subject,
      items: manifest.items.length,
      events: manifest.events.length,
      root: manifest.eventsRoot,
    },
  });
}

export interface BuildOptions {
  kernel: Kernel;
  signer: Signer;
  actor: string;
  anchors: Readonly<Record<string, string>>;
  subject: { type: string; id: string };
  select: (e: SignedEvent) => boolean;
  /** Evidence file metadata by address (name/mime are not always in the ledger). */
  describe?: (sha256: string) => { name: string; mime: string } | undefined;
  store?: EvidenceStore;
  now?: () => number;
}

export async function buildEvidencePackage(
  o: BuildOptions,
): Promise<{ pkg: EvidencePackage; files: Record<string, Uint8Array>; missing: string[] }> {
  const ws = o.kernel.workspaceId;
  const all = o.kernel.linearized();
  const byId = new Map(all.map((e) => [e.id, e]));
  const selected = all.filter(o.select);
  const shas = new Set(
    selected.map((e) => asText(e.payload["sha256"])).filter((s) => /^[0-9a-f]{64}$/.test(s)),
  );
  const include = new Map<string, SignedEvent>();
  for (const e of all) {
    if (
      TRUST_TYPES.has(e.header.type) ||
      (e.header.type === "evidence.custody.recorded" && shas.has(asText(e.payload["sha256"])))
    )
      include.set(e.id, e);
  }
  for (const e of selected) include.set(e.id, e);

  // Witness paths for authors that were removed.
  const removals = all.filter((e) => e.header.type === "workspace.device.removed");
  const authors = new Map<string, number>();
  for (const e of include.values()) {
    const low = authors.get(e.header.dev);
    if (low === undefined || e.header.seq < low) authors.set(e.header.dev, e.header.seq);
  }
  for (const r of removals) {
    const device = asText(r.payload["device"]);
    const low = authors.get(device);
    if (low !== undefined) for (const w of witnessPath(byId, r, device, low)) include.set(w.id, w);
  }
  const events = all.filter((e) => include.has(e.id));
  if (events.length > LIMITS.maxEvents)
    throw new TrustVaultError(
      "LimitExceeded",
      `package would hold ${String(events.length)} events`,
    );

  const checkpoint = await createCheckpoint({
    workspaceId: ws,
    events: all,
    signer: o.signer,
    ...(o.now ? { now: o.now } : {}),
  });
  const proofs: EvidencePackage["proofs"] = {};
  for (const e of events) {
    const p = proveInclusion(checkpoint, all, e.id);
    if (p) proofs[e.id] = p;
  }

  const files: Record<string, Uint8Array> = {};
  const missing: string[] = [];
  const items: ManifestItem[] = [];
  for (const sha of [...shas].sort()) {
    const attached = selected.find(
      (e) => asText(e.payload["sha256"]) === sha && typeof e.payload["size"] === "number",
    );
    const meta = o.describe?.(sha);
    let bytes: Uint8Array | null = null;
    if (o.store) {
      const r = await o.store.read(sha);
      if (r.state === "ok") bytes = r.bytes;
    }
    if (bytes) files[sha] = bytes;
    else missing.push(sha);
    const size = bytes?.length ?? (attached ? Number(attached.payload["size"]) : 0);
    if (size < 1) continue; // nothing reliable to list
    items.push({
      sha256: sha,
      size,
      name: meta?.name ?? (attached ? asText(attached.payload["name"]) : ""),
      mime:
        meta?.mime ?? (attached ? asText(attached.payload["mime"]) : "application/octet-stream"),
    });
  }
  for (const it of items) {
    if (!it.name) it.name = it.sha256.slice(0, 12);
    if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(it.mime)) it.mime = "application/octet-stream";
  }

  const manifest = await signManifest(
    {
      v: 1,
      typ: "evidence-manifest",
      ws,
      subject: o.subject,
      createdBy: { dev: o.signer.deviceId, actor: o.actor },
      createdAt: Math.trunc((o.now ?? Date.now)()),
      anchors: { ...o.anchors },
      items,
      events: events.map((e) => e.id),
      checkpoint: { root: checkpoint.root, size: checkpoint.size },
    },
    o.signer,
  );
  return {
    pkg: { v: 1, typ: "evidence-package", manifest, events, checkpoint, proofs },
    files,
    missing,
  };
}
