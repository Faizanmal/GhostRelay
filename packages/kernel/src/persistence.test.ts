/**
 * Persistence contract (memory and Dexie/IndexedDB via fake-indexeddb), storage ownership, atomic commits
 * and recovery after interrupted writes.
 */
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import type { Signer } from "./codec";
import { Kernel, type AppendCommand } from "./kernel";
import { DexiePersistence } from "./persistence/dexie";
import { MemoryPersistence } from "./persistence/memory";
import { emptyBatch, OwnershipError, type Persistence } from "./persistence/port";
import { WS, anchors, bootstrap, member, openKernel, testClock } from "./test-support";

const OP = member(21, ["operator"]);

let counter = 0;
function dexie(): DexiePersistence {
  counter++;
  return new DexiePersistence(`ghost-${String(counter)}`, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
}

const adapters: [string, () => Persistence][] = [
  ["memory", () => new MemoryPersistence()],
  ["dexie", dexie],
];

const task = (id: string, siteId = "site-1"): AppendCommand => ({
  type: "task.created",
  aggregate: { type: "task", id },
  payload: { title: `Task ${id}`, siteId, assetId: null, priority: "normal" },
});

async function member0(persistence: Persistence, signer: Signer = OP.signer) {
  const { events } = await bootstrap([OP]);
  const k = await Kernel.open({
    workspaceId: WS,
    persistence,
    anchors: anchors(),
    signer,
    actor: OP.actor,
    clock: testClock,
    snapshotEvery: 4,
  });
  await k.ingest(events);
  return k;
}

describe.each(adapters)("persistence contract: %s", (_name, make) => {
  it("survives reopen with identical ledger and projections, and serves indexed queries", async () => {
    const p = make();
    const k = await member0(p);
    for (let i = 0; i < 9; i++) await k.append(task(`t${String(i)}`, i % 2 ? "site-1" : "site-2"));
    await k.append({
      type: "task.assigned",
      aggregate: { type: "task", id: "t3" },
      payload: { assignee: "maria" },
    });
    const hash = k.stateHash();
    const ids = k.linearized().map((e) => e.id);
    expect((await k.query("rm_tasks", "siteId", "site-2")).map((r) => r.id)).toEqual([
      "t0",
      "t2",
      "t4",
      "t6",
      "t8",
    ]);
    expect((await k.query("rm_tasks", "assignee", "maria")).map((r) => r.id)).toEqual(["t3"]);
    expect((await k.query("rm_tasks", "status", "assigned")).map((r) => r.id)).toEqual(["t3"]);
    expect(await p.count("rm_tasks")).toBe(9);
    await k.close();

    const again = await Kernel.open({
      workspaceId: WS,
      persistence: p instanceof DexiePersistence ? reopenDexie(p) : p,
      anchors: anchors(),
      signer: OP.signer,
      actor: OP.actor,
      clock: testClock,
      snapshotEvery: 4,
      verifyOnOpen: "all",
    });
    expect(again.linearized().map((e) => e.id)).toEqual(ids);
    expect(again.stateHash()).toBe(hash);
    expect(again.status().recovery).toMatchObject({
      snapshotUsed: true,
      readModelsRewritten: false,
    });
    expect(again.unsyncedEvents()).toHaveLength(10);
    await again.markSynced(again.unsyncedEvents().map((e) => e.id));
    expect(again.status().unsynced).toBe(0);
  });

  it("refuses writes to stores through a non-owner", async () => {
    const p = make();
    await member0(p);
    const forged = {
      ...emptyBatch(),
      rows: [{ table: "rm_tasks", owner: "projection.assets", put: [{ id: "x" }], delete: [] }],
    };
    await expect(p.commit(forged)).rejects.toBeInstanceOf(OwnershipError);
    const kernelStore = {
      ...emptyBatch(),
      rows: [{ table: "events", owner: "projection.tasks", put: [{ id: "x" }], delete: [] }],
    };
    await expect(p.commit(kernelStore)).rejects.toBeInstanceOf(OwnershipError);
  });

  it("commits atomically: a batch that violates append-only leaves nothing behind", async () => {
    const p = make();
    const k = await member0(p);
    const e = await k.append(task("t1"));
    const batch = {
      ...emptyBatch(),
      events: [e],
      meta: { marker: "should-not-exist" },
      unsyncedPut: ["zzz"],
    };
    await expect(p.commit(batch)).rejects.toThrow();
    const loaded = await p.load();
    expect(loaded.meta["marker"]).toBeUndefined();
    expect(loaded.unsynced).not.toContain("zzz");
  });
});

function reopenDexie(previous: DexiePersistence): DexiePersistence {
  // Same IndexedDB factory and database name, new connection (simulates a page reload).
  const factory = (previous.db as unknown as { _options: { indexedDB: IDBFactory } })._options
    .indexedDB;
  return new DexiePersistence(previous.db.name, { indexedDB: factory, IDBKeyRange });
}

describe("recovery after interrupted writes", () => {
  it("completes a local write interrupted between reservation and commit, exactly once, with the same id", async () => {
    const p = new MemoryPersistence();
    const k = await member0(p);
    // Crash after the reservation is durable but before the event commit.
    p.failNextCommit = 2;
    await expect(k.append(task("t-crash"))).rejects.toThrow("simulated crash");
    const reservation = (await p.load()).reservations[0];
    expect(reservation).toBeDefined();
    await expect(k.append(task("t-other"))).rejects.toMatchObject({ code: "ConflictError" }); // never reuse the seq

    const reopened = await Kernel.open({
      workspaceId: WS,
      persistence: p,
      anchors: anchors(),
      signer: OP.signer,
      actor: OP.actor,
      clock: testClock,
    });
    expect(reopened.status().recovery.reservationsCompleted).toBe(1);
    const mine = reopened.linearized().filter((e) => e.header.dev === OP.signer.deviceId);
    expect(mine.map((e) => e.id)).toContain(reservation?.id);
    expect(new Set(mine.map((e) => e.header.seq)).size).toBe(mine.length); // one event per seq (P-SYS-2)
    expect(reopened.get("rm_tasks", "t-crash")).toBeDefined();
    expect((await p.load()).reservations).toHaveLength(0);
    await reopened.append(task("t-next"));
  });

  it("keeps the reservation when the device key is unavailable, and refuses new local writes", async () => {
    const p = new MemoryPersistence();
    let fail = true;
    const flaky: Signer = {
      deviceId: OP.signer.deviceId,
      sign: (m) => (fail ? Promise.reject(new Error("key locked")) : OP.signer.sign(m)),
    };
    const k = await member0(p, flaky);
    await expect(k.append(task("t1"))).rejects.toThrow("key locked");
    expect(k.status().unfinishedLocalWrites).toBe(1);
    fail = false;
    const reopened = await Kernel.open({
      workspaceId: WS,
      persistence: p,
      anchors: anchors(),
      signer: flaky,
      actor: OP.actor,
      clock: testClock,
    });
    expect(reopened.get("rm_tasks", "t1")).toBeDefined();
    expect(reopened.status().unfinishedLocalWrites).toBe(0);
  });

  it("rolls memory back to storage when an ingest commit fails", async () => {
    const { anchor } = await bootstrap([OP]);
    const p = new MemoryPersistence();
    const k = await openKernel(null, p);
    const events = anchor.linearized();
    p.failNextCommit = 1;
    await expect(k.ingest(events)).rejects.toThrow("simulated crash");
    expect(k.status().events).toBe(0);
    await k.ingest(events);
    expect(k.status().events).toBe(events.length);
  });

  it("refuses to open when a stored event was modified (IntegrityError)", async () => {
    const p = new MemoryPersistence();
    const k = await member0(p);
    const e = await k.append(task("t1"));
    p.tamper((d) => {
      const stored = d.events.get(e.id);
      if (stored)
        d.events.set(e.id, { ...stored, payload: { ...stored.payload, title: "edited at rest" } });
    });
    await expect(
      Kernel.open({
        workspaceId: WS,
        persistence: p,
        anchors: anchors(),
        clock: testClock,
        verifyOnOpen: "all",
      }),
    ).rejects.toMatchObject({ code: "IntegrityError" });
  });

  it("rebuilds read models when the snapshot or read-model cursor does not match the ledger", async () => {
    const p = new MemoryPersistence();
    const k = await member0(p);
    for (let i = 0; i < 6; i++) await k.append(task(`t${String(i)}`));
    const hash = k.stateHash();
    p.tamper((d) => {
      if (d.snapshot)
        d.snapshot = { ...d.snapshot, state: d.snapshot.state.replace("Task t0", "Task XX") };
      d.meta.set("readModels", { position: 1, digest: "0".repeat(64), projectors: "old@0" });
    });
    const reopened = await Kernel.open({
      workspaceId: WS,
      persistence: p,
      anchors: anchors(),
      clock: testClock,
    });
    expect(reopened.status().recovery).toMatchObject({
      snapshotUsed: false,
      readModelsRewritten: true,
    });
    expect(reopened.stateHash()).toBe(hash);
    expect(p.rows("rm_tasks").find((r) => r.id === "t0")?.["title"]).toBe("Task t0");
  });

  it("an aborted Dexie transaction persists nothing (IndexedDB transaction semantics, via fake-indexeddb)", async () => {
    const p = dexie();
    const k = await member0(p);
    const e = await k.append(task("t1"));
    const before = await p.load();
    await expect(
      p.commit({
        ...emptyBatch(),
        events: [e],
        quarantinePut: [{ key: "q", reason: "x", detail: "", raw: "", firstSeen: 0 }],
      }),
    ).rejects.toThrow();
    const after = await p.load();
    expect(after.quarantine.length).toBe(before.quarantine.length);
    expect(after.events.length).toBe(before.events.length);
  });
});
