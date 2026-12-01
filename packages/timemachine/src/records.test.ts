import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROJECTORS,
  Kernel,
  MemoryPersistence,
  defaultRegistry,
} from "@ghostrelay/kernel/core";
import { CheckpointIndex } from "./checkpoints";
import { DexieTimeMachineStore } from "./dexie";
import { Replayer } from "./replay";
import { SESSION_EVENTS, SESSION_TABLE, recordSession, sessionProjector } from "./session";
import { createSnapshot, verifySnapshot } from "./snapshots";
import { MemoryTimeMachineStore, type TimeMachineStore } from "./store";
import { ANCHORS, ANCHOR, MEMBERS, replayer, run, sync, world } from "./test-support";
import {
  addFindings,
  addNote,
  attachSnapshot,
  exportWorkspace,
  importWorkspace,
  newWorkspace,
  pinEvent,
  saveScenario,
  setCut,
  unpinEvent,
} from "./workspace";
import { prepare } from "./ledger";

const fail = (): never => {
  throw new Error("fixture missing");
};

describe("snapshots", () => {
  it("a causal snapshot survives late events, a position snapshot reports the change", async () => {
    const { anchor, replicas } = await world();
    const [ana, bo] = [replicas[0] ?? fail(), replicas[1] ?? fail()];
    const reg = (id: string) => ({
      type: "asset.registered",
      aggregate: { type: "asset", id },
      payload: { name: id, kind: "pump", siteId: "site-1" },
    });
    await ana.append(reg("asset-a"));
    await ana.append(reg("asset-b"));
    await sync(ana, anchor);
    const first = replayer(anchor);
    const tip = first.ledger.events.at(-1) ?? fail();
    const causal = createSnapshot(first.replayer, {
      id: "c",
      name: "causal",
      cut: { kind: "causal", ids: [tip.id] },
      at: 1,
    });
    const position = createSnapshot(first.replayer, {
      id: "p",
      name: "position",
      cut: { kind: "position", k: first.ledger.events.length },
      at: 2,
    });
    expect(causal.eventCount).toBe(first.ledger.events.length);

    // bo was offline: its events have low Lamport values and sort before ana's.
    await bo.append(reg("asset-c"));
    await bo.append(reg("asset-d"));
    await sync(bo, anchor);
    const later = replayer(anchor);
    expect(later.ledger.events.length).toBe(first.ledger.events.length + 2);
    expect(verifySnapshot(later.replayer, causal).ok).toBe(true);
    const v = verifySnapshot(later.replayer, position);
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.reason).toBe("state-changed");
      expect(v.detail).toMatch(/not stable under late events/);
    }
  });

  it("reports a changed projector instead of comparing hashes of different folds", async () => {
    const { kernel } = await run(
      Array.from({ length: 8 }, (_, i) => ({
        who: 0,
        action: i,
        target: i,
        choice: i,
        sync: true,
      })),
    );
    const { replayer: r, ledger } = replayer(kernel);
    const snap = createSnapshot(r, { id: "s", name: "s", cut: { kind: "position", k: 3 }, at: 5 });
    const other = new Replayer(ledger, {
      projectors: DEFAULT_PROJECTORS.slice(0, 1),
      registry: defaultRegistry(),
    });
    const v = verifySnapshot(other, snap);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("projector-changed");
  });

  it("reports an unknown event in a causal snapshot", async () => {
    const { kernel } = await run(
      Array.from({ length: 4 }, (_, i) => ({
        who: 0,
        action: i,
        target: i,
        choice: i,
        sync: true,
      })),
    );
    const { replayer: r } = replayer(kernel);
    const snap = createSnapshot(r, { id: "s", name: "s", cut: { kind: "position", k: 2 }, at: 5 });
    const v = verifySnapshot(r, { ...snap, cut: { kind: "causal", ids: ["f".repeat(64)] } });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("unknown-event");
  });
});

describe("investigation workspace", () => {
  it("collects evidence and round-trips through a verified export", async () => {
    const { kernel } = await run(
      Array.from({ length: 6 }, (_, i) => ({
        who: i % 3,
        action: i,
        target: i,
        choice: i,
        sync: true,
      })),
    );
    const { replayer: r, ledger } = replayer(kernel);
    const snap = createSnapshot(r, {
      id: "snap-1",
      name: "before",
      cut: { kind: "position", k: 3 },
      at: 10,
    });
    let w = newWorkspace({ id: "inv-1", title: "Pump 2 outage", at: 1, assetIds: ["asset-2"] });
    const evId = ledger.events[3]?.id ?? fail();
    w = pinEvent(w, evId, "first symptom", 2);
    w = setCut(w, { kind: "causal", ids: [evId] }, 3);
    w = addNote(w, { id: "n1", text: "Operator reported noise.", author: "ana" }, 4);
    w = attachSnapshot(w, snap.id, 5);
    w = saveScenario(
      w,
      { id: "sc1", name: "Fail pump", base: { kind: "position", k: 3 }, overrides: [] },
      6,
    );
    w = addFindings(
      w,
      [
        {
          id: "f1",
          origin: "model",
          source: "GhostMind investigator",
          scope: "historical",
          kind: "observation",
          statement: "Asset 2 was degraded.",
          refs: ["asset:asset-2"],
          confidence: null,
          asOf: { kind: "position", k: 3 },
          at: 7,
        },
      ],
      7,
    );
    expect(w.updatedAt).toBe(7);
    expect(unpinEvent(w, evId, 8).pinned).toHaveLength(0);
    const out = exportWorkspace(w, [snap]);
    expect(importWorkspace(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(out.snapshots).toHaveLength(1);
  });

  it("rejects tampered, malformed and hostile imports", () => {
    const w = newWorkspace({ id: "inv", title: "T", at: 1 });
    const good = exportWorkspace(w, []);
    const tamper = JSON.parse(JSON.stringify(good)) as typeof good;
    tamper.workspace.title = "Changed";
    expect(() => importWorkspace(tamper)).toThrow(/digest/);
    expect(() => importWorkspace({ ...good, extra: 1 })).toThrow();
    expect(() =>
      importWorkspace(JSON.parse('{"__proto__":{"polluted":true},"schema":"x"}')),
    ).toThrow();
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    const huge = JSON.parse(JSON.stringify(good)) as typeof good;
    huge.workspace.notes = Array.from({ length: 501 }, (_, i) => ({
      id: `n${String(i)}`,
      text: "x",
      at: 1,
      author: "a",
    }));
    expect(() => importWorkspace(huge)).toThrow();
    expect(() => newWorkspace({ id: "bad id!", title: "T", at: 1 })).toThrow();
    expect(() => addNote(w, { id: "n", text: "", author: "a" }, 2)).toThrow(
      /InvalidWorkspace|text|too_small|>=/i,
    );
  });
});

describe("session records", () => {
  it("records metadata only, through an explicit call, and never changes replayed state", async () => {
    const registry = defaultRegistry().register(...SESSION_EVENTS);
    const k = await Kernel.open({
      workspaceId: "ws-tm",
      persistence: new MemoryPersistence(),
      anchors: ANCHORS,
      signer: ANCHOR.signer,
      actor: ANCHOR.actor,
      registry,
      projectors: [...DEFAULT_PROJECTORS, sessionProjector],
    });
    await k.append({
      type: "workspace.created",
      aggregate: { type: "workspace", id: "ws-tm" },
      payload: { name: "t" },
    });
    const before = prepare(k, { registry });
    const r0 = new Replayer(before, { projectors: DEFAULT_PROJECTORS, registry });
    const hashBefore = r0.head().stateHash();
    const id = await recordSession(k, {
      sessionId: "sess-1",
      mode: "scenario",
      cut: { kind: "causal", ids: [before.events[0]?.id ?? fail()] },
      overridesHash: "a".repeat(64),
      simulated: true,
    });
    const e = k.linearized().find((x) => x.id === id) ?? fail();
    expect(e.header.type).toBe("replay.session.recorded");
    expect(Object.keys(e.payload).sort()).toEqual([
      "atEvent",
      "cutDigest",
      "cutKind",
      "mode",
      "overridesHash",
      "sessionId",
      "simulated",
    ]);
    expect(k.get(SESSION_TABLE, "sess-1")?.["mode"]).toBe("scenario");
    // Replaying with the replay projector set ignores the record.
    const after = prepare(k, { registry });
    const r1 = new Replayer(after, { projectors: DEFAULT_PROJECTORS, registry });
    expect(r1.head().stateHash()).toBe(hashBefore);
  });

  it("is refused for a role that may not record, and rejects extra payload fields", async () => {
    const registry = defaultRegistry().register(...SESSION_EVENTS);
    const { anchor } = await world();
    const field = await Kernel.open({
      workspaceId: "ws-tm",
      persistence: new MemoryPersistence(),
      anchors: ANCHORS,
      signer: MEMBERS[2]?.signer ?? fail(),
      actor: "cy",
      registry,
    });
    await field.ingest(anchor.linearized());
    await expect(
      recordSession(field, {
        sessionId: "s",
        mode: "playback",
        cut: { kind: "position", k: 1 },
        overridesHash: null,
        simulated: false,
      }),
    ).rejects.toThrow();
    const op = await Kernel.open({
      workspaceId: "ws-tm",
      persistence: new MemoryPersistence(),
      anchors: ANCHORS,
      signer: MEMBERS[0]?.signer ?? fail(),
      actor: "ana",
      registry,
    });
    await op.ingest(anchor.linearized());
    await expect(
      op.append({
        type: "replay.session.recorded",
        aggregate: { type: "replay_session", id: "s2" },
        payload: {
          sessionId: "s2",
          mode: "playback",
          cutKind: "position",
          atEvent: null,
          cutDigest: "a".repeat(64),
          overridesHash: null,
          simulated: false,
          state: { rows: [] },
        },
      }),
    ).rejects.toThrow();
  });
});

describe.each<[string, () => TimeMachineStore]>([
  ["memory", () => new MemoryTimeMachineStore()],
  ["dexie", () => new DexieTimeMachineStore(`tm-test-${String(Math.random())}`)],
])("%s store", (_name, make) => {
  it("persists checkpoints, snapshots, workspaces and receipts", async () => {
    const { kernel } = await run(
      Array.from({ length: 24 }, (_, i) => ({
        who: i % 3,
        action: i,
        target: i,
        choice: i,
        sync: i % 3 === 0,
      })),
    );
    const store = make();
    const a = replayer(kernel, { checkpointEvery: 4 });
    const n = a.ledger.events.length;
    a.replayer.warm();
    await store.putCheckpoints(a.replayer.index.drainNew());
    const index = new CheckpointIndex();
    for (const c of await store.loadCheckpoints()) index.restore(c);
    expect(index.size).toBe(a.replayer.index.size);
    const b = replayer(kernel, { checkpointEvery: 4, index });
    const s = b.replayer.stateAt({ kind: "position", k: n });
    expect(s.meta.usedCheckpoint).not.toBeNull();
    expect(s.stateHash()).toBe(kernel.stateHash());

    const snap = createSnapshot(a.replayer, {
      id: "s1",
      name: "x",
      cut: { kind: "position", k: 3 },
      at: 3,
    });
    await store.putSnapshot(snap);
    expect(await store.listSnapshots()).toEqual([snap]);
    await store.deleteSnapshot("s1");
    expect(await store.listSnapshots()).toEqual([]);

    const w = newWorkspace({ id: "w1", title: "W", at: 1 });
    await store.putWorkspace(w);
    expect((await store.listWorkspaces())[0]).toEqual(w);
    await store.deleteWorkspace("w1");
    expect(await store.listWorkspaces()).toEqual([]);

    await store.put([
      { id: "x".repeat(64), at: 5 },
      { id: "y".repeat(64), at: null },
    ]);
    const rec = await store.load();
    expect(rec.get("x".repeat(64))).toBe(5);
    expect(rec.get("y".repeat(64))).toBeNull();
    await store.clearCheckpoints();
    expect(await store.loadCheckpoints()).toEqual([]);
    await store.close();
  });
});
