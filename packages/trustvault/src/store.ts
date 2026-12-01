/**
 * Content-addressed evidence storage. The address of a file is SHA-256 of its bytes. Reads re-hash the stored
 * bytes and refuse to return anything that does not match its address, so a corrupted or substituted file is
 * reported, never silently served. Storage does not make data immutable: anyone with write access to the
 * backing medium can delete or replace files. The hash check detects replacement; it cannot prevent loss.
 */
import { sha256Hex } from "@ghostrelay/kernel/core";
import { LIMITS } from "./limits";
import { TrustVaultError } from "./spec";

const ADDRESS = /^[0-9a-f]{64}$/;

export function isAddress(text: string): boolean {
  return ADDRESS.test(text);
}

/** Raw byte storage keyed by address. Implementations do not verify; `EvidenceStore` does. */
export interface BlobBackend {
  read(address: string): Promise<Uint8Array | null>;
  /** Must be atomic: a reader sees either nothing or the complete bytes. */
  write(address: string, bytes: Uint8Array): Promise<void>;
  remove(address: string): Promise<void>;
  list(): Promise<string[]>;
}

export class MemoryBlobBackend implements BlobBackend {
  readonly blobs = new Map<string, Uint8Array>();
  read(address: string) {
    const b = this.blobs.get(address);
    return Promise.resolve(b ? b.slice() : null);
  }
  write(address: string, bytes: Uint8Array) {
    this.blobs.set(address, bytes.slice());
    return Promise.resolve();
  }
  remove(address: string) {
    this.blobs.delete(address);
    return Promise.resolve();
  }
  list() {
    return Promise.resolve([...this.blobs.keys()].sort());
  }
}

export type ReadResult =
  { state: "ok"; bytes: Uint8Array } | { state: "missing" } | { state: "corrupt"; actual: string };

export interface StoreAuditEntry {
  address: string;
  state: "ok" | "corrupt" | "misnamed";
  actual?: string;
}

export class EvidenceStore {
  constructor(
    private readonly backend: BlobBackend,
    private readonly maxBytes: number = LIMITS.maxItemBytes,
  ) {}

  /** Store bytes and return their address. Idempotent: storing the same bytes twice is a no-op. */
  async put(bytes: Uint8Array): Promise<{ address: string; size: number; existed: boolean }> {
    if (bytes.length === 0) throw new TrustVaultError("ValidationError", "evidence file is empty");
    if (bytes.length > this.maxBytes)
      throw new TrustVaultError(
        "LimitExceeded",
        `evidence file is ${String(bytes.length)} bytes, limit ${String(this.maxBytes)}`,
      );
    const address = sha256Hex(bytes);
    const current = await this.read(address);
    if (current.state === "ok") return { address, size: bytes.length, existed: true };
    // A corrupt copy is replaced by the genuine bytes (the address proves which one is genuine).
    await this.backend.write(address, bytes);
    return { address, size: bytes.length, existed: false };
  }

  async read(address: string): Promise<ReadResult> {
    if (!isAddress(address)) throw new TrustVaultError("ValidationError", "invalid address");
    const bytes = await this.backend.read(address);
    if (!bytes) return { state: "missing" };
    const actual = sha256Hex(bytes);
    return actual === address ? { state: "ok", bytes } : { state: "corrupt", actual };
  }

  /** Verified read. Throws on missing or corrupt content. */
  async get(address: string): Promise<Uint8Array> {
    const r = await this.read(address);
    if (r.state === "ok") return r.bytes;
    throw new TrustVaultError(
      r.state === "missing" ? "NotFound" : "IntegrityError",
      r.state === "missing"
        ? `evidence ${address.slice(0, 12)} is not stored on this node`
        : `evidence ${address.slice(0, 12)} is corrupt (stored bytes hash to ${r.actual.slice(0, 12)})`,
    );
  }

  async has(address: string): Promise<boolean> {
    return (await this.read(address)).state === "ok";
  }

  /** Local deletion (e.g. retention). Ledger records about the file are unaffected and still verifiable. */
  remove(address: string): Promise<void> {
    if (!isAddress(address)) throw new TrustVaultError("ValidationError", "invalid address");
    return this.backend.remove(address);
  }

  /** Re-hash every stored file. */
  async audit(): Promise<StoreAuditEntry[]> {
    const out: StoreAuditEntry[] = [];
    for (const name of await this.backend.list()) {
      if (!isAddress(name)) {
        out.push({ address: name, state: "misnamed" });
        continue;
      }
      const r = await this.read(name);
      if (r.state === "ok") out.push({ address: name, state: "ok" });
      else if (r.state === "corrupt")
        out.push({ address: name, state: "corrupt", actual: r.actual });
    }
    return out;
  }
}
