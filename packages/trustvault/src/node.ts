/**
 * Node adapters: file-backed content-addressed evidence store and keyfile storage.
 * File permissions are set to owner-only (0600/0700) where the OS honors POSIX modes. On Windows, Node ignores
 * most mode bits; protect the directory with NTFS ACLs (docs/security/key-lifecycle.md).
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { BlobBackend } from "./store";
import { isAddress } from "./store";
import { TrustVaultError } from "./spec";
import type { Keyfile } from "./keys";

export class FileBlobBackend implements BlobBackend {
  constructor(private readonly dir: string) {}

  private path(address: string): string {
    if (!isAddress(address)) throw new TrustVaultError("ValidationError", "invalid address");
    return join(this.dir, address.slice(0, 2), address);
  }

  async read(address: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.path(address)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** Write to a temporary file, then rename: readers never see partial content. */
  async write(address: string, bytes: Uint8Array): Promise<void> {
    const target = this.path(address);
    await mkdir(join(this.dir, address.slice(0, 2)), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${randomUUID()}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o600, flag: "wx" });
    await rename(tmp, target);
  }

  async remove(address: string): Promise<void> {
    await rm(this.path(address), { force: true });
  }

  async list(): Promise<string[]> {
    const out: string[] = [];
    let shards: string[];
    try {
      shards = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    for (const shard of shards.sort()) {
      if (!/^[0-9a-f]{2}$/.test(shard)) continue;
      for (const name of (await readdir(join(this.dir, shard))).sort())
        if (!name.endsWith(".tmp")) out.push(name);
    }
    return out;
  }
}

export async function writeKeyfile(path: string, file: Keyfile): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await rename(tmp, path);
}

export async function readKeyfile(path: string): Promise<unknown> {
  const text = await readFile(path, "utf8");
  if (text.length > 4096) throw new TrustVaultError("LimitExceeded", "keyfile is too large");
  return JSON.parse(text) as unknown;
}
