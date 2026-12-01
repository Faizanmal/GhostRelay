"use client";

/**
 * Knowledge Hub on the browser: the typed hub client, downloaded collections (offline index) and the lookup
 * used by GhostMind, FlowEngine and FieldOps. The offline index never leaves the device. Hub lookups send the
 * query text to the hub and need a signed-in session.
 *
 * A local (offline) workspace is linked to one hub workspace by the user; the link and the collections live in
 * this browser only.
 */
import {
  KnowledgeClient,
  OfflineIndex,
  passageFromHit,
  passageFromOffline,
  type Passage,
} from "@ghostrelay/knowledge";
import { OfflineKnowledgeStore } from "@ghostrelay/knowledge/dexie";
import { hub } from "@/lib/hub";

const LINK_KEY = (localWs: string) => `ghostrelay-knowledge-link:${localWs}`;

export function getLink(localWs: string): string | null {
  try {
    return localStorage.getItem(LINK_KEY(localWs));
  } catch {
    return null;
  }
}

export function setLink(localWs: string, hubWorkspaceId: string | null): void {
  if (hubWorkspaceId) localStorage.setItem(LINK_KEY(localWs), hubWorkspaceId);
  else localStorage.removeItem(LINK_KEY(localWs));
}

export function hubClient(hubWorkspaceId: string): KnowledgeClient {
  return new KnowledgeClient(
    (path, init) =>
      hub<unknown>(path, {
        ...(init?.method ? { method: init.method } : {}),
        ...(init?.body !== undefined ? { body: init.body } : {}),
      }),
    hubWorkspaceId,
  );
}

let store: OfflineKnowledgeStore | null = null;
export function offlineStore(): OfflineKnowledgeStore {
  store ??= new OfflineKnowledgeStore();
  return store;
}

const indexes = new Map<string, Promise<OfflineIndex>>();

/** The verified, unexpired collections of one hub workspace, loaded from this device. */
export function offlineIndex(hubWorkspaceId: string, fresh = false): Promise<OfflineIndex> {
  if (fresh) indexes.delete(hubWorkspaceId);
  let p = indexes.get(hubWorkspaceId);
  if (!p) {
    const index = new OfflineIndex();
    p = offlineStore()
      .loadInto(index, hubWorkspaceId)
      .then(() => index);
    indexes.set(hubWorkspaceId, p);
  }
  return p;
}

export type LookupSource = "offline" | "hub" | "auto";

export interface LookupResult {
  passages: Passage[];
  /** Which source produced the passages, so the UI can say so. */
  source: "offline" | "hub" | "none";
  note: string | null;
}

/**
 * Passages for a query in the hub workspace linked to `localWs`.
 * `auto`: downloaded collections first (the normal case, works during an outage, sends nothing off the device);
 * the hub only when no downloaded collection has a matching passage.
 */
export async function lookupForLocal(
  localWs: string,
  q: { query: string; limit: number; source: LookupSource; collection?: string | null },
): Promise<LookupResult> {
  const hubWs = getLink(localWs);
  if (!hubWs)
    return {
      passages: [],
      source: "none",
      note: "No hub workspace is linked to this device workspace.",
    };
  const offline = async (): Promise<LookupResult> => {
    const ix = await offlineIndex(hubWs);
    ix.expire(Date.now());
    const r = ix.search(q.query, {
      limit: q.limit,
      ...(q.collection ? { collections: [q.collection] } : {}),
    });
    return {
      passages: r.hits.map(passageFromOffline),
      source: "offline",
      note: ix.size === 0 ? "No collection is downloaded to this device." : r.degradedReason,
    };
  };
  if (q.source === "offline") return offline();
  if (q.source === "auto") {
    const local = await offline();
    if (local.passages.length) return local;
  }
  try {
    const r = await hubClient(hubWs).search(q.query, {
      limit: q.limit,
      ...(q.collection ? { filters: { collections: [q.collection] } } : {}),
    });
    return { passages: r.hits.map(passageFromHit), source: "hub", note: r.degraded_reason };
  } catch (e) {
    if (q.source === "hub")
      return {
        passages: [],
        source: "none",
        note: e instanceof Error ? e.message : "The hub could not be reached.",
      };
    return offline();
  }
}
