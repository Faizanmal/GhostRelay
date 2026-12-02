/**
 * Verification of signed offline collections. The hub signs `TAG || utf8(manifest_json)` with the workspace
 * Ed25519 key. A client accepts a bundle only if
 *
 *  1. the signature verifies (strict RFC 8032, `zip215: false`, same verifier as the kernel),
 *  2. the signing key is pinned for the workspace (first key seen is pinned on the first verified download;
 *     after that a different key is refused until the user re-pins it explicitly),
 *  3. the manifest parses, names the expected workspace, and has not expired.
 *
 * Bundles are re-verified every time they are loaded from storage, so tampering at rest is detected.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  BundleManifestSchema,
  SignedBundleSchema,
  type BundleManifest,
  type SignedBundle,
} from "./schema";

export const TAG_BUNDLE = new TextEncoder().encode("ghostrelay/kb-bundle/v1\u0000");

export type BundleError =
  | "malformed"
  | "bad-signature"
  | "key-not-pinned"
  | "wrong-workspace"
  | "expired"
  | "hash-mismatch";

export class BundleRejected extends Error {
  constructor(
    readonly code: BundleError,
    detail: string,
  ) {
    super(detail);
    this.name = "BundleRejected";
  }
}

export function b64uDecode(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length > 8192)
    throw new BundleRejected("malformed", "bad base64url");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export interface PinStore {
  pinned(workspaceId: string): Promise<string | null>;
  pin(workspaceId: string, publicKeyB64u: string): Promise<void>;
}

export interface VerifiedBundle {
  manifest: BundleManifest;
  signed: SignedBundle;
  keyId: string;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Pure verification against a known public key. */
export function verifySignedBundle(
  raw: unknown,
  expect: { workspaceId: string; publicKey: string; now: number },
): VerifiedBundle {
  const parsed = SignedBundleSchema.safeParse(raw);
  if (!parsed.success) throw new BundleRejected("malformed", "not a signed bundle");
  const signed = parsed.data;
  if (signed.public_key !== expect.publicKey)
    throw new BundleRejected(
      "key-not-pinned",
      "bundle is signed by a key that is not pinned for this workspace",
    );
  const body = new TextEncoder().encode(signed.manifest_json);
  if (bytesToHex(sha256(body)) !== signed.manifest_sha256)
    throw new BundleRejected("hash-mismatch", "manifest hash does not match");
  let ok = false;
  try {
    ok = ed25519.verify(
      b64uDecode(signed.signature),
      concat(TAG_BUNDLE, body),
      b64uDecode(signed.public_key),
      {
        zip215: false,
      },
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new BundleRejected("bad-signature", "signature does not verify");
  let json: unknown;
  try {
    json = JSON.parse(signed.manifest_json);
  } catch {
    throw new BundleRejected("malformed", "manifest is not JSON");
  }
  const m = BundleManifestSchema.safeParse(json);
  if (!m.success)
    throw new BundleRejected("malformed", "manifest does not match the bundle schema");
  if (m.data.workspace_id !== expect.workspaceId)
    throw new BundleRejected("wrong-workspace", "bundle belongs to another workspace");
  if (Date.parse(m.data.expires_at) <= expect.now)
    throw new BundleRejected("expired", `bundle expired at ${m.data.expires_at}`);
  return { manifest: m.data, signed, keyId: signed.key_id };
}

/** Verify a freshly downloaded bundle, pinning the key on first use (TOFU) for the workspace. */
export async function acceptDownloadedBundle(
  raw: unknown,
  o: { workspaceId: string; pins: PinStore; now: number },
): Promise<VerifiedBundle> {
  const parsed = SignedBundleSchema.safeParse(raw);
  if (!parsed.success) throw new BundleRejected("malformed", "not a signed bundle");
  const pinned = await o.pins.pinned(o.workspaceId);
  const key = pinned ?? parsed.data.public_key;
  const verified = verifySignedBundle(raw, {
    workspaceId: o.workspaceId,
    publicKey: key,
    now: o.now,
  });
  if (!pinned) await o.pins.pin(o.workspaceId, key);
  return verified;
}
