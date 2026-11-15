"use client";

/**
 * Cached workspace trust data for offline verification: workspace public keys and the newest verified
 * revocation list. Both are public, signed or integrity-checked data, so localStorage is acceptable.
 * The list is only replaced by a verified list with a higher epoch (rollback protection).
 */
import {
  b64uDecode,
  newerRevocationList,
  verifyOfflineGrant,
  verifyRevocationList,
  type KeySet,
  type OfflineGrant,
  type RevocationList,
} from "@ghostrelay/trust";
import { hub, type SignedDocument, type WorkspaceKey } from "./hub";

interface CachedTrust {
  keys: Record<string, string>;
  revocations: RevocationList | null;
  refreshedAt: number;
}

const storageKey = (workspaceId: string) => `ghostrelay-trust:${workspaceId}`;

export function loadTrust(workspaceId: string): CachedTrust | null {
  const raw = localStorage.getItem(storageKey(workspaceId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedTrust;
  } catch {
    return null;
  }
}

function keySet(keys: Record<string, string>): KeySet {
  return Object.fromEntries(Object.entries(keys).map(([kid, key]) => [kid, b64uDecode(key)]));
}

/** Online step: fetch keys and the signed revocation list, verify, and cache. */
export async function refreshTrust(workspaceId: string): Promise<CachedTrust> {
  const [keys, list] = await Promise.all([
    hub<WorkspaceKey[]>(`/v1/workspaces/${workspaceId}/keys`),
    hub<SignedDocument>(`/v1/workspaces/${workspaceId}/revocations`),
  ]);
  const keyMap = Object.fromEntries(keys.map((k) => [k.kid, k.public_key]));
  const verified = verifyRevocationList(list.token, { workspaceId, keys: keySet(keyMap) });
  const previous = loadTrust(workspaceId);
  const cached: CachedTrust = {
    keys: { ...previous?.keys, ...keyMap },
    revocations: newerRevocationList(previous?.revocations ?? null, verified),
    refreshedAt: Date.now(),
  };
  localStorage.setItem(storageKey(workspaceId), JSON.stringify(cached));
  return cached;
}

/** Offline step: verify a grant using only cached data. Throws TrustError with the rejection reason. */
export function verifyGrantOffline(
  workspaceId: string,
  token: string,
  devicePublicKey: string,
): OfflineGrant {
  const cached = loadTrust(workspaceId);
  if (!cached) throw new Error("no cached trust data; refresh while online first");
  return verifyOfflineGrant(token, {
    workspaceId,
    keys: keySet(cached.keys),
    now: Math.floor(Date.now() / 1000),
    revocations: cached.revocations,
    devicePublicKey: b64uDecode(devicePublicKey),
  });
}
