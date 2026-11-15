/**
 * Node benchmark (run with `pnpm --filter @ghostrelay/kernel bench`). Generates a signed workload once,
 * saves it for the Chromium run, and measures the kernel on in-memory storage and on Dexie over
 * fake-indexeddb (an in-process IndexedDB implementation, NOT a browser's IndexedDB).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { SignedEvent } from "../src/envelope";
import { cpus, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { it } from "vitest";
import { DexiePersistence } from "../src/persistence/dexie";
import { webCryptoVerifier } from "../src/codec";
import { MemoryPersistence } from "../src/persistence/memory";
import type { Persistence } from "../src/persistence/port";
import { generate, measure } from "./workload";

const OUT = join(import.meta.dirname, ".out");
const TOTAL = Number(process.env["BENCH_EVENTS"] ?? 5000);

it("kernel benchmark (node)", async () => {
  mkdirSync(OUT, { recursive: true });
  const genStart = performance.now();
  // Generation (not measured as a result) uses the fast verifier; the events are ordinary signed events.
  // BENCH_REUSE=1 reuses the previous workload so runs are comparable.
  const cached = join(OUT, "events.json");
  const reuse = process.env["BENCH_REUSE"] === "1" && existsSync(cached);
  const events = reuse
    ? (JSON.parse(readFileSync(cached, "utf8")) as SignedEvent[])
    : await generate(TOTAL, () => new MemoryPersistence(), webCryptoVerifier());
  const generateMs = reuse ? 0 : performance.now() - genStart;
  if (!reuse) writeFileSync(cached, JSON.stringify(events));

  const memoryStores = new Map<string, MemoryPersistence>();
  const memory = (name: string): Persistence => {
    const existing = memoryStores.get(name);
    if (existing) return existing;
    const p = new MemoryPersistence();
    memoryStores.set(name, p);
    return p;
  };
  const heapBefore = process.memoryUsage().heapUsed;
  const memoryResult = await measure("node + MemoryPersistence", events, memory);
  const heapAfter = process.memoryUsage().heapUsed;

  const fakeFactory = () => {
    const factory = new IDBFactory();
    return (name: string): Persistence =>
      new DexiePersistence(name, { indexedDB: factory, IDBKeyRange });
  };
  const fakeResult = await measure(
    "node + Dexie 4.4.7 + fake-indexeddb 6.2.8",
    events,
    fakeFactory(),
  );
  const fakeWebCrypto = await measure(
    "node + Dexie 4.4.7 + fake-indexeddb 6.2.8",
    events,
    fakeFactory(),
    webCryptoVerifier(),
  );

  const report = {
    generatedAt: new Date().toISOString(),
    hardware: {
      cpu: cpus()[0]?.model ?? "unknown",
      threads: cpus().length,
      ramGiB: Number((totalmem() / 2 ** 30).toFixed(1)),
      os: `${platform()} ${release()}`,
      node: process.version,
    },
    workload: {
      events: events.length,
      devices: 4,
      reused: reuse,
      generateMs: Number(generateMs.toFixed(1)),
      bytes: JSON.stringify(events).length,
    },
    heapDeltaMiB: Number(((heapAfter - heapBefore) / 2 ** 20).toFixed(1)),
    results: [memoryResult, fakeResult, fakeWebCrypto],
  };
  writeFileSync(join(OUT, "node-results.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}, 1_800_000);
