/**
 * Deferred evidence-file sync (relaynet RN-08): events reference files by SHA-256 and sync first; the files
 * follow over any live session in verified chunks, multi-hop through relays, across faults and reconnects.
 */
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defaultRegistry, type EventDefinition } from "@ghostrelay/kernel/core";
import { BlobIntegrityError, MemoryBlobStore, blobHash, blobSync, type BlobStore } from "./blobs";
import { startEdgeNode } from "./node/edge-node";
import { FileBlobStore } from "./node/file-blob-store";
import { Reconnector, TRANSPORTS } from "./transport";
import { LoopbackNetwork } from "./transports/loopback";
import { dialWebSocket } from "./transports/websocket";
import {
  WS,
  anchors,
  connect,
  converged,
  founder,
  replica,
  signer,
  waitFor,
  type Replica,
} from "./test-support";

// Test-local stand-in for the FieldOps event (relaynet must not depend on FieldOps).
const EVIDENCE: EventDefinition = {
  type: "evidence.attached",
  aggregate: "evidence",
  current: 1,
  schemas: {
    1: z
      .object({
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        size: z.number().int().min(0),
        name: z.string(),
      })
      .strict(),
  },
  roles: ["owner", "admin", "operator", "field"],
};
const registry = () => defaultRegistry().register(EVIDENCE);
const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const C = { signer: signer(3), actor: "cai", roles: ["field" as const] };
const R = { signer: signer(4), actor: "relay", roles: ["viewer" as const] };

function bytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

async function attach(r: Replica, store: BlobStore, id: string, file: Uint8Array): Promise<string> {
  const hash = blobHash(file);
  await store.put(hash, file, "image/jpeg");
  await r.kernel.append({
    type: "evidence.attached",
    aggregate: { type: "evidence", id },
    payload: { sha256: hash, size: file.length, name: `${id}.jpg` },
  });
  return hash;
}

async function world(stores: Record<string, BlobStore>) {
  const opts = (k: string) => ({
    registry: registry(),
    blobs: (kernel: Replica["kernel"]) => blobSync(kernel, stores[k] ?? new MemoryBlobStore()),
  });
  const f = await founder([B, C, R], {}, opts("f"));
  const genesis = f.kernel.linearized();
  const b = await replica("b", B.signer, B.actor, {}, opts("b"));
  const c = await replica("c", C.signer, C.actor, {}, opts("c"));
  const r = await replica("r", R.signer, R.actor, {}, opts("r"));
  for (const x of [b, c, r]) await x.kernel.ingest(genesis);
  return { f, b, c, r };
}

/** A store that serves wrong bytes for every file (a faulty or malicious sender). */
class LyingStore extends MemoryBlobStore {
  override async get(hash: string): Promise<Uint8Array | null> {
    const real = await super.get(hash);
    if (!real) return null;
    real[0] = (real[0] ?? 0) ^ 0xff;
    return real;
  }
}

describe("deferred evidence-file sync", () => {
  it("a file captured offline follows its event after reconnect, chunked, verified and acknowledged", async () => {
    const stores = { f: new MemoryBlobStore(), c: new MemoryBlobStore() };
    const { f, c } = await world(stores);
    const file = bytes(900_000, 7); // several chunks with the 1 MiB frame limit
    const hash = await attach(c, stores.c, "ev-1", file);
    expect(await blobSync(f.kernel, stores.f).wanted()).toEqual([]); // f has not seen the event yet

    const net = new LoopbackNetwork(3);
    expect(c.kernel.status().unsynced).toBe(1);
    const [sc] = connect(net, c, f);
    await waitFor(() => converged([c, f]), 20_000, "events converge");
    // The peer's frontier covers c's write: it is no longer local-only.
    await waitFor(() => c.kernel.status().unsynced === 0, 10_000, "local write marked shared");
    const start = Date.now();
    while (!(await stores.f.has(hash))) {
      if (Date.now() - start > 20_000) throw new Error("file did not arrive");
      await new Promise((r) => setTimeout(r, 20));
    }
    const got = await stores.f.get(hash);
    expect(got && blobHash(got)).toBe(hash);
    expect(got?.length).toBe(file.length);
    await waitFor(() => sc.stats.blobsSent === 1, 10_000, "sent stat");
    let meta = await stores.c.meta(hash);
    for (let i = 0; i < 100 && !meta?.sentTo.includes(f.signer.deviceId); i++) {
      await new Promise((r) => setTimeout(r, 20));
      meta = await stores.c.meta(hash);
    }
    expect(meta?.sentTo).toContain(f.signer.deviceId);
    expect(await blobSync(f.kernel, stores.f).wanted()).toEqual([]);
    for (const x of [f, c]) x.node.close();
  });

  it("files cross a read-only relay without a direct link, and survive drops, duplicates and a link kill", async () => {
    const stores = { f: new MemoryBlobStore(), c: new MemoryBlobStore(), r: new MemoryBlobStore() };
    const { f, c, r } = await world(stores);
    const files = [bytes(300_000, 1), bytes(1200, 2), bytes(5, 3)];
    const hashes: string[] = [];
    for (const [i, file] of files.entries())
      hashes.push(await attach(c, stores.c, `ev-${String(i)}`, file));

    const net = new LoopbackNetwork(11);
    net.faults = { drop: 0.05, duplicate: 0.05, jitterMs: 15, corrupt: 0 };
    const [cr] = connect(net, c, r);
    // Kill the c<->r link once mid-transfer, then reconnect.
    await waitFor(
      () => cr.stats.blobBytesOut > 0 || cr.state === "closed",
      20_000,
      "transfer start",
    );
    net.partition("c", "r");
    net.heal("c", "r");
    // Every link redials: with 5% drops a handshake frame can be lost, and a session that never
    // authenticates closes on its handshake timeout.
    const keep = (a: Replica, b: Replica) => {
      const rc = new Reconnector(
        () => {
          const [la, lb] = net.link(a.name, b.name);
          b.node.attach(lb, "R", TRANSPORTS.loopback);
          return Promise.resolve(la);
        },
        (link) => a.node.attach(link, "I", TRANSPORTS.loopback),
        { baseMs: 20, maxMs: 200 },
      );
      rc.start();
      return rc;
    };
    const dials = [keep(c, r), keep(r, f)];
    const have = async (s: BlobStore) =>
      (await Promise.all(hashes.map((h) => s.has(h)))).every(Boolean);
    const start = Date.now();
    while (!(await have(stores.f))) {
      if (Date.now() - start > 60_000) throw new Error("files did not reach f through the relay");
      await new Promise((res) => setTimeout(res, 50));
    }
    expect(await have(stores.r)).toBe(true);
    for (const [i, h] of hashes.entries())
      expect((await stores.f.get(h))?.length).toBe(files[i]?.length);
    await waitFor(() => converged([c, r, f]), 20_000, "events converge");
    for (const d of dials) d.stop();
    for (const x of [f, c, r]) x.node.close();
  });

  it("rejects a file whose bytes do not match the signed hash and keeps asking honest peers", async () => {
    const liar = new LyingStore();
    const stores = { f: new MemoryBlobStore(), c: liar, b: new MemoryBlobStore() };
    const { f, b, c } = await world(stores);
    const file = bytes(50_000, 9);
    const hash = await attach(c, liar, "ev-x", file);
    await b.kernel.ingest(c.kernel.linearized());

    const net = new LoopbackNetwork(5);
    const [, sf] = connect(net, c, f);
    await waitFor(() => converged([c, f]), 20_000, "events converge");
    await waitFor(() => sf.stats.violations > 0, 20_000, "violation recorded");
    expect(await stores.f.has(hash)).toBe(false);

    // An honest peer (b) holding the real file arrives: f gets it from b.
    await stores.b.put(hash, file);
    connect(net, b, f);
    const start = Date.now();
    while (!(await stores.f.has(hash))) {
      if (Date.now() - start > 30_000) throw new Error("file did not arrive from the honest peer");
      await new Promise((res) => setTimeout(res, 50));
    }
    expect(blobHash((await stores.f.get(hash)) ?? new Uint8Array())).toBe(hash);
    for (const x of [f, b, c]) x.node.close();
  });

  it("stores refuse bytes that do not match the hash (memory and file stores)", async () => {
    const file = bytes(64, 4);
    const wrong = blobHash(bytes(64, 5));
    await expect(new MemoryBlobStore().put(wrong, file)).rejects.toBeInstanceOf(BlobIntegrityError);
    const fs = new FileBlobStore(mkdtempSync(join(tmpdir(), "gr-blobs-")));
    await expect(fs.put(wrong, file)).rejects.toBeInstanceOf(BlobIntegrityError);
    await fs.put(blobHash(file), file, "text/plain");
    expect((await fs.get(blobHash(file)))?.length).toBe(64);
    expect((await fs.meta(blobHash(file)))?.mime).toBe("text/plain");
    expect(await fs.has("../../etc/passwd")).toBe(false);
  });

  it("the edge node (default registry, durable file store) relays evidence files between WebSocket clients", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "gr-edge-blobs-"));
    const edge = await startEdgeNode({
      dataDir,
      workspaceId: WS,
      anchors: anchors(),
      port: 0,
      label: "blobs",
      limits: { ackTimeoutMs: 120, maxRetries: 8, handshakeTimeoutMs: 3000 },
    });
    const stores = { f: new MemoryBlobStore(), c: new MemoryBlobStore() };
    const { f, c } = await world(stores);
    await f.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: edge.deviceId, actor: edge.actor, roles: ["viewer"], label: "edge" },
    });
    await c.kernel.ingest(f.kernel.linearized());
    const file = bytes(200_000, 21);
    const hash = await attach(c, stores.c, "ev-edge", file);
    const dial = (x: Replica) => {
      const rc = new Reconnector(
        () => dialWebSocket(edge.url),
        (link) => x.node.attach(link, "I", TRANSPORTS["websocket-edge"]),
        { baseMs: 50, maxMs: 500 },
      );
      rc.start();
      return rc;
    };
    const dc = dial(c);
    try {
      const start = Date.now();
      while (!existsBlob(dataDir, hash)) {
        if (Date.now() - start > 30_000) throw new Error("edge did not store the file");
        await new Promise((res) => setTimeout(res, 50));
      }
      dc.stop();
      for (const s of c.node.sessions()) s.close("c goes offline");
      const df = dial(f);
      try {
        const t = Date.now();
        while (!(await stores.f.has(hash))) {
          if (Date.now() - t > 30_000) throw new Error("f did not get the file from the edge");
          await new Promise((res) => setTimeout(res, 50));
        }
      } finally {
        df.stop();
      }
      expect((await stores.f.get(hash))?.length).toBe(file.length);
    } finally {
      for (const x of [f, c]) x.node.close();
      await edge.close();
    }
  });
});

/** The edge node publishes a file atomically under `<dataDir>/blobs/<hash>` once it is verified. */
function existsBlob(dataDir: string, hash: string): boolean {
  return existsSync(join(dataDir, "blobs", hash));
}
