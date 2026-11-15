/** Edge-node blob store: one file per SHA-256 under `<dir>/<hash>`, metadata in `<dir>/<hash>.json`. */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { BlobIntegrityError, blobHash, type BlobMeta, type BlobStore } from "../blobs";

const HEX64 = /^[0-9a-f]{64}$/;

export class FileBlobStore implements BlobStore {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }
  private path(hash: string): string {
    if (!HEX64.test(hash)) throw new BlobIntegrityError("invalid blob hash");
    return join(this.dir, hash);
  }
  has(hash: string): Promise<boolean> {
    return Promise.resolve(HEX64.test(hash) && existsSync(this.path(hash)));
  }
  get(hash: string): Promise<Uint8Array | null> {
    if (!HEX64.test(hash) || !existsSync(this.path(hash))) return Promise.resolve(null);
    const bytes = new Uint8Array(readFileSync(this.path(hash)));
    if (blobHash(bytes) !== hash)
      return Promise.reject(new BlobIntegrityError(`stored blob ${hash} is corrupted`));
    return Promise.resolve(bytes);
  }
  put(hash: string, bytes: Uint8Array, mime = "application/octet-stream"): Promise<void> {
    if (blobHash(bytes) !== hash)
      return Promise.reject(new BlobIntegrityError("blob bytes do not match their hash"));
    const p = this.path(hash);
    if (!existsSync(p)) {
      writeFileSync(`${p}.part`, bytes);
      renameSync(`${p}.part`, p); // atomic publish: readers never see a partial file
      writeFileSync(
        `${p}.json`,
        JSON.stringify({ hash, size: bytes.length, mime, createdAt: Date.now(), sentTo: [] }),
      );
    }
    return Promise.resolve();
  }
  meta(hash: string): Promise<BlobMeta | null> {
    try {
      return Promise.resolve(
        JSON.parse(readFileSync(`${this.path(hash)}.json`, "utf8")) as BlobMeta,
      );
    } catch {
      return Promise.resolve(null);
    }
  }
  async markSent(hash: string, peer: string): Promise<void> {
    const m = await this.meta(hash);
    if (m && !m.sentTo.includes(peer))
      writeFileSync(
        `${this.path(hash)}.json`,
        JSON.stringify({ ...m, sentTo: [...m.sentTo, peer] }),
      );
  }
  async list(): Promise<BlobMeta[]> {
    const out: BlobMeta[] = [];
    for (const f of readdirSync(this.dir))
      if (HEX64.test(f))
        out.push((await this.meta(f)) ?? { hash: f, size: 0, mime: "", createdAt: 0, sentTo: [] });
    return out;
  }
}
