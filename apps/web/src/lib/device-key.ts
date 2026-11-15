"use client";

/**
 * Browser device identity (ADR 0020, ADR 0017).
 * Preferred: WebCrypto Ed25519 key generated with extractable=false. The CryptoKey object is stored in
 * IndexedDB; JavaScript can use it to sign but can never read the private key bytes.
 * Fallback (browser without WebCrypto Ed25519): software key via @noble, labeled `software`.
 */
import {
  b64uDecode,
  b64uEncode,
  publicKeyFromSeed,
  requestSigningString,
  signWithSeed,
} from "@ghostrelay/trust";

const DB_NAME = "ghostrelay-device";
const STORE = "keys";

export type KeyStorage = "webcrypto-nonextractable" | "software";

export interface StoredDeviceKey {
  workspaceId: string;
  storage: KeyStorage;
  publicKey: string; // base64url raw
  privateKey?: CryptoKey;
  seed?: string; // software fallback only
  deviceId?: string;
  grant?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE, { keyPath: "workspaceId" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB error"));
  });
}

export async function loadDeviceKey(workspaceId: string): Promise<StoredDeviceKey | null> {
  const value = await withStore<StoredDeviceKey | undefined>("readonly", (s) => s.get(workspaceId));
  return value ?? null;
}

export async function saveDeviceKey(key: StoredDeviceKey): Promise<void> {
  await withStore("readwrite", (s) => s.put(key));
}

export async function forgetDeviceKey(workspaceId: string): Promise<void> {
  await withStore("readwrite", (s) => s.delete(workspaceId));
}

export async function ed25519Supported(): Promise<boolean> {
  try {
    await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
    return true;
  } catch {
    return false;
  }
}

export async function generateDeviceKey(workspaceId: string): Promise<StoredDeviceKey> {
  if (await ed25519Supported()) {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    return {
      workspaceId,
      storage: "webcrypto-nonextractable",
      publicKey: b64uEncode(raw),
      privateKey: pair.privateKey,
    };
  }
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return {
    workspaceId,
    storage: "software",
    publicKey: b64uEncode(publicKeyFromSeed(seed)),
    seed: b64uEncode(seed),
  };
}

export async function signBytes(key: StoredDeviceKey, message: Uint8Array): Promise<string> {
  if (key.privateKey) {
    const signature = await crypto.subtle.sign(
      { name: "Ed25519" },
      key.privateKey,
      message as BufferSource,
    );
    return b64uEncode(new Uint8Array(signature));
  }
  if (!key.seed) throw new Error("device key has no signing material");
  return b64uEncode(signWithSeed(b64uDecode(key.seed), message));
}

function nonce(): string {
  return b64uEncode(crypto.getRandomValues(new Uint8Array(18)));
}

/** Perform a device-signed request through the /hub proxy. `path` is the API path (starts with /v1). */
export async function deviceFetch<T>(
  key: StoredDeviceKey,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  if (!key.deviceId) throw new Error("device is not enrolled");
  const raw = new TextEncoder().encode(body === undefined ? "" : JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const n = nonce();
  const message = requestSigningString({
    method,
    pathWithQuery: path,
    body: raw,
    timestamp,
    nonce: n,
    deviceId: key.deviceId,
  });
  const response = await fetch(`/hub${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-gr-device": key.deviceId,
      "x-gr-timestamp": timestamp,
      "x-gr-nonce": n,
      "x-gr-signature": await signBytes(key, message),
    },
    body: method === "GET" ? null : (raw as BufferSource),
    cache: "no-store",
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = (data as { detail?: string } | null)?.detail ?? response.statusText;
    throw new Error(detail);
  }
  return data as T;
}
