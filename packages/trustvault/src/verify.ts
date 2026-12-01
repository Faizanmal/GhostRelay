/**
 * Independent evidence verification. Given an evidence package, the file bytes, and trust anchors pinned by the
 * verifier, re-checks every hash and signature without using any ledger or network:
 *
 *   manifest id + events root + creator signature
 *   → every event: envelope schema, id hash, payload digest, Ed25519 signature, workspace
 *   → device trust: anchors, admission chain, removals, rotation certificates
 *   → every file: SHA-256 and size against the manifest, and whether a signed event attests to it
 *   → optional checkpoint: signature and Merkle inclusion proof for every event
 *
 * Each result is one of `valid`, `invalid`, `unknown-trust`, `revoked-device`. The overall result is the worst.
 * `valid` means the bytes are unchanged and were signed by a device the pinned anchors vouch for. It does not
 * mean the recorded facts are accurate.
 */
import { asText, sha256Hex, type SignedEvent } from "@ghostrelay/kernel/core";
import { verifyCheckpointSignature, verifyEventInclusion } from "./audit";
import { type EvidencePackage, verifyManifest } from "./manifest";
import { keyFingerprint } from "./spec";
import { classifyEvent, deriveTrust, worst, type EventVerdict, type TrustState } from "./trust";

export interface VerifyOptions {
  /**
   * Trust anchors pinned by the verifier (device id → principal), obtained out of band, e.g. by comparing the
   * workspace owner's key fingerprint. If omitted, the manifest's self-asserted anchors are used and nothing
   * can be better than `unknown-trust`.
   */
  anchors?: Readonly<Record<string, string>>;
}

export interface ItemVerdict {
  sha256: string;
  name: string;
  size: number;
  state: TrustState | "missing";
  reasons: string[];
}

export interface DeviceSummary {
  kid: string;
  fingerprint: string;
  actor: string;
  status: "anchor" | "admitted" | "removed" | "unknown";
  rotatedTo: string | null;
}

export interface VerificationReport {
  overall: TrustState;
  anchorsSource: "pinned" | "self-asserted";
  workspace: string;
  subject: { type: string; id: string };
  manifest: { id: string; state: TrustState; signer: EventVerdict["state"]; reasons: string[] };
  events: (EventVerdict & { included: "proven" | "not-proven" | "no-checkpoint" })[];
  items: ItemVerdict[];
  checkpoint: {
    state: "valid" | "invalid" | "absent";
    signer: TrustState | null;
    reasons: string[];
  };
  devices: DeviceSummary[];
  counts: Record<TrustState | "missing", number>;
  /** Fixed statements on what this verification does and does not establish. */
  scope: string[];
}

export const VERIFICATION_SCOPE = [
  "Checks that bytes are unchanged since signing and which device keys signed them.",
  "A valid signature does not prove that the recorded facts are accurate.",
  "Device trust is derived from the pinned anchors and the admissions inside the package, not from a live ledger.",
  "Role permissions (AuthCausal) are enforced when events enter a ledger and are not re-evaluated here.",
];

/** Signer classification for a non-event artifact (manifest, checkpoint) signed by `dev` as `actor`. */
function signerState(
  model: ReturnType<typeof deriveTrust>,
  dev: string,
  actor: string | null,
): { state: TrustState; reason: string | null } {
  const d = model.devices.get(dev);
  if (!d) return { state: "unknown-trust", reason: "signer is not an anchor or admitted device" };
  if (actor !== null && d.actor !== actor)
    return { state: "unknown-trust", reason: `signer is admitted for ${d.actor}, not ${actor}` };
  if (d.removals.length)
    return { state: "revoked-device", reason: "signer device has been removed from the workspace" };
  return { state: "valid", reason: null };
}

export function verifyEvidencePackage(
  pkg: EvidencePackage,
  files: Readonly<Record<string, Uint8Array>> = {},
  options: VerifyOptions = {},
): VerificationReport {
  const m = pkg.manifest;
  const anchors = options.anchors ?? m.anchors;
  const model = deriveTrust(m.ws, pkg.events, anchors);

  // Manifest
  const manifestReasons: string[] = [];
  const mCheck = verifyManifest(m);
  if (!mCheck.ok) manifestReasons.push(...mCheck.problems);
  const packageIds = pkg.events.map((e) => (typeof e.id === "string" ? e.id : "?"));
  const listed = new Set(m.events);
  const extra = packageIds.filter((id) => !listed.has(id));
  const absent = m.events.filter((id) => !packageIds.includes(id));
  if (extra.length)
    manifestReasons.push(`${String(extra.length)} events are not listed in the manifest`);
  if (absent.length) manifestReasons.push(`${String(absent.length)} listed events are missing`);
  const mSigner = signerState(model, m.createdBy.dev, m.createdBy.actor);
  if (mSigner.reason) manifestReasons.push(`manifest ${mSigner.reason}`);
  const manifestState: TrustState =
    !mCheck.ok || extra.length || absent.length ? "invalid" : mSigner.state;

  // Checkpoint
  const cp = pkg.checkpoint;
  const cpReasons: string[] = [];
  let cpState: "valid" | "invalid" | "absent" = "absent";
  let cpSigner: TrustState | null = null;
  if (cp) {
    cpState = "valid";
    if (cp.ws !== m.ws) {
      cpState = "invalid";
      cpReasons.push("checkpoint belongs to another workspace");
    }
    if (!verifyCheckpointSignature(cp)) {
      cpState = "invalid";
      cpReasons.push("checkpoint signature does not verify");
    }
    if (m.checkpoint && (m.checkpoint.root !== cp.root || m.checkpoint.size !== cp.size)) {
      cpState = "invalid";
      cpReasons.push("checkpoint does not match the one named in the manifest");
    }
    const s = signerState(model, cp.createdBy, null);
    cpSigner = s.state;
    if (s.reason) cpReasons.push(`checkpoint ${s.reason}`);
  } else if (m.checkpoint) {
    cpState = "invalid";
    cpReasons.push("manifest names a checkpoint that is not in the package");
  }

  // Events
  const events = pkg.events.map((raw) => {
    const v = classifyEvent(model, raw);
    let included: "proven" | "not-proven" | "no-checkpoint" = "no-checkpoint";
    if (cp && cpState === "valid" && v.state !== "invalid") {
      const proof = pkg.proofs[v.id];
      included = proof && verifyEventInclusion(cp, v.id, proof) ? "proven" : "not-proven";
      if (included === "not-proven") {
        v.state = "invalid";
        v.reasons.push("not included in the signed checkpoint");
      }
    }
    return { ...v, included };
  });

  // Items: bytes vs manifest, and a signed event that names the same hash.
  const attesting = new Map<string, TrustState[]>();
  for (const v of events) {
    const e: SignedEvent | undefined = pkg.events.find((x) => x.id === v.id);
    const sha = e && typeof e.payload === "object" ? asText(e.payload["sha256"]) : "";
    if (sha) attesting.set(sha, [...(attesting.get(sha) ?? []), v.state]);
  }
  const items: ItemVerdict[] = m.items.map((it) => {
    const bytes = files[it.sha256];
    if (!bytes) return { ...it, state: "missing", reasons: ["file bytes were not provided"] };
    if (sha256Hex(bytes) !== it.sha256)
      return { ...it, state: "invalid", reasons: ["file bytes do not match the recorded SHA-256"] };
    if (bytes.length !== it.size)
      return { ...it, state: "invalid", reasons: ["file size does not match the manifest"] };
    const att = attesting.get(it.sha256) ?? [];
    if (!att.length)
      return {
        ...it,
        state: "unknown-trust",
        reasons: ["hash matches but no signed ledger event records this file"],
      };
    const best = att.includes("valid") ? "valid" : worst(att);
    return {
      ...it,
      state: best,
      reasons: best === "valid" ? [] : ["only attested by events that are not valid"],
    };
  });

  const devices: DeviceSummary[] = [...model.devices.values()].map((d) => ({
    kid: d.kid,
    fingerprint: keyFingerprint(d.kid),
    actor: d.actor,
    status: d.status,
    rotatedTo: d.rotatedTo,
  }));
  for (const v of events)
    if (v.dev !== "?" && !model.devices.has(v.dev) && !devices.some((d) => d.kid === v.dev)) {
      let fingerprint = "unparseable key";
      try {
        fingerprint = keyFingerprint(v.dev);
      } catch {
        // keep placeholder
      }
      devices.push({ kid: v.dev, fingerprint, actor: v.actor, status: "unknown", rotatedTo: null });
    }

  const states: TrustState[] = [
    manifestState,
    ...events.map((e) => e.state),
    // Unchecked bytes cannot support a `valid` result.
    ...items.map((i): TrustState => (i.state === "missing" ? "unknown-trust" : i.state)),
  ];
  if (cpState === "invalid") states.push("invalid");
  if (cpSigner) states.push(cpSigner);
  let overall = worst(states);
  const anchorsSource = options.anchors ? "pinned" : "self-asserted";
  if (anchorsSource === "self-asserted" && overall === "valid") overall = "unknown-trust";

  const counts: Record<TrustState | "missing", number> = {
    valid: 0,
    invalid: 0,
    "unknown-trust": 0,
    "revoked-device": 0,
    missing: 0,
  };
  for (const e of events) counts[e.state]++;
  for (const i of items) counts[i.state]++;

  return {
    overall,
    anchorsSource,
    workspace: m.ws,
    subject: m.subject,
    manifest: {
      id: m.manifestId,
      state: manifestState,
      signer: mSigner.state,
      reasons: manifestReasons,
    },
    events,
    items,
    checkpoint: { state: cpState, signer: cpSigner, reasons: cpReasons },
    devices,
    counts,
    scope: [
      ...VERIFICATION_SCOPE,
      ...(anchorsSource === "self-asserted"
        ? ["No anchors were pinned: the package's own anchor claim was used, so trust is unknown."]
        : []),
    ],
  };
}
