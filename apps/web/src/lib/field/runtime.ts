"use client";

/**
 * Browser field node: Ghost Kernel on IndexedDB + RelayNet sync node, no hub required.
 * Device key: WebCrypto Ed25519, non-extractable, kept in IndexedDB (software fallback labeled, ADR 0020).
 * Local workspaces are listed in localStorage (ids, names, anchors: public data only).
 */
import {
  DexiePersistence,
  Kernel,
  b64uDecode,
  b64uEncode,
  type Signer,
} from "@ghostrelay/kernel/core";
import { fieldOpsProjectors, fieldOpsRegistry, type FieldOpsContext } from "@ghostrelay/fieldops";
import { TWIN_EVENTS, twinProjector } from "@ghostrelay/twinforge";
import { FLOW_EVENTS, flowProjector } from "@ghostrelay/flowengine";
import { MIND_EVENTS } from "@ghostrelay/mind";
import { liveProjectors, replayRegistry } from "@/lib/timemachine/composition";
import {
  DexieBlobStore,
  LocalStorageCursorStore,
  SyncNode,
  blobSync,
  exportBundle,
  importBundle,
  newKeyCode,
  openBundle,
  parseKeyCode,
  type BundleBody,
} from "@ghostrelay/relaynet/browser";
import {
  generateDeviceKey,
  loadDeviceKey,
  saveDeviceKey,
  signBytes,
  type StoredDeviceKey,
} from "@/lib/device-key";

const REGISTRY = "ghostrelay-field-workspaces";
const KEY_SLOT = "field-device";

export interface LocalWorkspace {
  ws: string;
  name: string;
  actor: string;
  anchors: Record<string, string>;
  createdAt: number;
}

export interface Runtime {
  meta: LocalWorkspace;
  kernel: Kernel;
  node: SyncNode;
  signer: Signer;
  keyStorage: string;
  /** Evidence files of this workspace (IndexedDB, content-addressed, owner relaynet.blobs). */
  files: DexieBlobStore;
  /** FieldOps command context bound to this device. */
  ops: FieldOpsContext;
}

export function listWorkspaces(): LocalWorkspace[] {
  try {
    return JSON.parse(localStorage.getItem(REGISTRY) ?? "[]") as LocalWorkspace[];
  } catch {
    return [];
  }
}

function saveWorkspace(w: LocalWorkspace): void {
  localStorage.setItem(
    REGISTRY,
    JSON.stringify([...listWorkspaces().filter((x) => x.ws !== w.ws), w]),
  );
}

/** This browser's device key (one per browser profile), created on first use. */
export async function deviceKey(): Promise<StoredDeviceKey> {
  const existing = await loadDeviceKey(KEY_SLOT);
  if (existing) return existing;
  const key = await generateDeviceKey(KEY_SLOT);
  await saveDeviceKey(key);
  return key;
}

function signerFor(key: StoredDeviceKey): Signer {
  return { deviceId: key.publicKey, sign: async (m) => b64uDecode(await signBytes(key, m)) };
}

const runtimes = new Map<string, Promise<Runtime>>();

export function openRuntime(meta: LocalWorkspace): Promise<Runtime> {
  let r = runtimes.get(meta.ws);
  if (!r) {
    r = (async () => {
      const key = await deviceKey();
      const signer = signerFor(key);
      const kernel = await Kernel.open({
        workspaceId: meta.ws,
        persistence: new DexiePersistence(`gr-field-${meta.ws}`),
        anchors: meta.anchors,
        signer,
        actor: meta.actor,
        // FieldOps (ADR 0023) and TwinForge (ADR 0024) events and projections on one ledger. A changed
        // projector set rebuilds read models on open.
        registry: replayRegistry(),
        // Includes the session read model (tm_sessions); replays do not fold it (composition.ts).
        projectors: liveProjectors(),
      });
      const files = new DexieBlobStore(`gr-blobs-${meta.ws}`);
      const node = await SyncNode.create({
        kernel,
        signer,
        actor: meta.actor,
        workspaceId: meta.ws,
        cursors: new LocalStorageCursorStore(`ghostrelay-field-cursors:${meta.ws}`),
        blobs: blobSync(kernel, files),
      });
      const ops: FieldOpsContext = {
        kernel,
        deviceId: signer.deviceId,
        actor: meta.actor,
        evidence: files,
      };
      return { meta, kernel, node, signer, keyStorage: key.storage, files, ops };
    })();
    runtimes.set(meta.ws, r);
  }
  return r;
}

export function actorId(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "user"
  );
}

/** Found a new offline workspace with this browser's device as its trust anchor. */
export async function foundWorkspace(name: string, person: string): Promise<LocalWorkspace> {
  const key = await deviceKey();
  const actor = actorId(person);
  const meta: LocalWorkspace = {
    ws: `ws-${b64uEncode(crypto.getRandomValues(new Uint8Array(9)))}`.replace(/_/g, "x"),
    name,
    actor,
    anchors: { [key.publicKey]: actor },
    createdAt: Date.now(),
  };
  const rt = await openRuntime(meta);
  await rt.kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: meta.ws },
    payload: { name },
  });
  await rt.kernel.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: meta.ws },
    payload: { siteId: "site-main", name: "Main site" },
  });
  saveWorkspace(meta);
  return meta;
}

// ------------------------------------------------------------------ pairing and invites

const PAIR = "GRPAIR1.";
const INVITE = "GRINV1.";

export async function pairingCode(
  person: string,
): Promise<{ code: string; actor: string; device: string }> {
  const key = await deviceKey();
  const actor = actorId(person);
  return {
    code:
      PAIR +
      b64uEncode(
        new TextEncoder().encode(
          JSON.stringify({ dev: key.publicKey, actor, label: person.slice(0, 80) }),
        ),
      ),
    actor,
    device: key.publicKey,
  };
}

export function parsePairingCode(code: string): { dev: string; actor: string; label: string } {
  const t = code.trim();
  if (!t.startsWith(PAIR) || t.length > 1000) throw new Error("not a GhostRelay pairing code");
  const v = JSON.parse(new TextDecoder().decode(b64uDecode(t.slice(PAIR.length)))) as {
    dev?: unknown;
    actor?: unknown;
    label?: unknown;
  };
  if (
    typeof v.dev !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(v.dev) ||
    typeof v.actor !== "string" ||
    typeof v.label !== "string"
  )
    throw new Error("pairing code is malformed");
  return { dev: v.dev, actor: v.actor, label: v.label };
}

/** Admit a device and return an invite: an encrypted bundle of the whole ledger plus its key, as one text code. */
export async function admitAndInvite(
  rt: Runtime,
  pairing: string,
  role: string,
): Promise<{ invite: string; bundle: Uint8Array; key: string }> {
  const p = parsePairingCode(pairing);
  await rt.kernel.append({
    type: "workspace.device.admitted",
    aggregate: { type: "workspace", id: rt.meta.ws },
    payload: { device: p.dev, actor: p.actor, roles: [role], label: p.label },
  });
  const key = newKeyCode();
  const { bytes } = await exportBundle({
    kernel: rt.kernel,
    signer: rt.signer,
    actor: rt.meta.actor,
    workspaceId: rt.meta.ws,
    anchors: rt.meta.anchors,
    key: parseKeyCode(key),
  });
  return { invite: `${INVITE}${key.slice(5)}.${b64uEncode(bytes)}`, bundle: bytes, key };
}

/** Join from an invite code (or a bundle file plus key): opens the workspace locally and imports the ledger. */
export async function joinFromInvite(
  input: { invite?: string; bundle?: Uint8Array; key?: string },
  person: string,
): Promise<LocalWorkspace> {
  let bytes = input.bundle;
  let key = input.key ?? "";
  if (input.invite) {
    const t = input.invite.trim();
    if (!t.startsWith(INVITE)) throw new Error("not a GhostRelay invite code");
    const [k, b] = t.slice(INVITE.length).split(".");
    key = `GRK1.${k ?? ""}`;
    bytes = b64uDecode(b ?? "");
  }
  if (!bytes) throw new Error("no invite data");
  const body: BundleBody = await openBundle(bytes, parseKeyCode(key));
  const me = await deviceKey();
  const actor = actorId(person);
  const meta: LocalWorkspace = {
    ws: body.ws,
    name: body.ws,
    actor,
    anchors: body.anchors,
    createdAt: Date.now(),
  };
  const rt = await openRuntime(meta);
  await importBundle(rt.kernel, body, body.ws);
  if (rt.kernel.memberRoles(me.publicKey, actor).size === 0)
    throw new Error("this invite does not admit this device under that name");
  meta.name = String(rt.kernel.get("rm_workspace", body.ws)?.["name"] ?? body.ws);
  saveWorkspace(meta);
  return meta;
}
