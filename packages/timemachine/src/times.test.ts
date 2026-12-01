import { describe, expect, it } from "vitest";
import { Kernel, MemoryPersistence, defaultRegistry } from "@ghostrelay/kernel/core";
import { z } from "zod";
import { authorityAt } from "./authority";
import { resolveCut } from "./cut";
import { prepare } from "./ledger";
import { BASELINE_KEY, ReceiptRecorder, flagsOf, timesOf } from "./times";
import { MemoryTimeMachineStore } from "./store";
import {
  ANCHOR,
  ANCHORS,
  MEMBERS,
  WS,
  clockFrom,
  replayer,
  run,
  sync,
  world,
} from "./test-support";

describe("time axes", () => {
  it("keeps occurrence, observation, causal and receipt time as separate fields", async () => {
    const { kernel } = await run(
      Array.from({ length: 12 }, (_, i) => ({
        who: i % 3,
        action: i,
        target: i,
        choice: i,
        sync: i % 4 === 0,
      })),
    );
    const receipts = new Map(kernel.linearized().map((e, i) => [e.id, 5_000 + i] as const));
    const { ledger } = replayer(kernel, {}, receipts);
    for (const e of ledger.events) {
      const t = timesOf(ledger, e);
      expect(t.observedAt).toBe(e.event.header.wall);
      expect(t.lamport).toBe(e.event.header.lamport);
      expect(t.receivedAt).toBe(receipts.get(e.id));
      // No payload `at` in these events: occurrence falls back to the wall claim and says so.
      expect(t.occurredSource).toBe("wall");
    }
  });

  it("reads occurrence from a payload claim and flags skew, late arrival and causal inversion", async () => {
    const registry = defaultRegistry().register({
      type: "probe.reading.recorded",
      aggregate: "probe",
      current: 1,
      schemas: { 1: z.object({ at: z.number().int().min(0), value: z.number().int() }).strict() },
      roles: ["owner"],
    });
    const wall = 2_000_000_000_000;
    const k = await Kernel.open({
      workspaceId: WS,
      persistence: new MemoryPersistence(),
      anchors: ANCHORS,
      signer: ANCHOR.signer,
      actor: ANCHOR.actor,
      registry,
      clock: clockFrom(wall),
    });
    await k.append({
      type: "workspace.created",
      aggregate: { type: "workspace", id: WS },
      payload: { name: "t" },
    });
    const probe = (at: number) =>
      k.append({
        type: "probe.reading.recorded",
        aggregate: { type: "probe", id: "p1" },
        payload: { at, value: 1 },
      });
    const first = await probe(wall - 3_600_000); // claims an hour before it was recorded
    const second = await probe(wall - 7_200_000); // claims to be earlier than its own predecessor
    const receipts = new Map(
      k.linearized().map((e) => [e.id, e.header.wall + 10 * 60_000] as const),
    );
    const ledger = prepare(k, { registry, receipts });
    expect(ledger.sources).toEqual(["payload.at", "wall"]);
    const a = ledger.byId.get(first.id) ?? fail();
    const b = ledger.byId.get(second.id) ?? fail();
    expect(a.occurredSource).toBe("payload.at");
    expect(a.occurredAt).toBe(wall - 3_600_000);
    expect(a.observedAt).toBe(first.header.wall);
    expect(flagsOf(ledger, a)).toEqual({ skew: true, late: true, inversion: false });
    expect(flagsOf(ledger, b).inversion).toBe(true);
    // The workspace.created event has no claim: its occurrence is the wall clock and is not flagged skewed.
    const w = ledger.events[0] ?? fail();
    expect(w.occurredSource).toBe("wall");
    expect(flagsOf(ledger, w).skew).toBe(false);
    // Unknown receipt is not "late".
    const unknown = prepare(k, { registry, receipts: new Map([[a.id, null]]) });
    expect(flagsOf(unknown, unknown.byId.get(a.id) ?? fail()).late).toBe(false);
    expect(unknown.byId.get(a.id)?.receivedAt).toBeNull();
  });
  it("flags an event that claims to have happened before its causal parent", () => {
    // Direct construction: two prepared events on the same clock source with inverted claims.
    const p = fakeLedger([
      { id: "a".repeat(64), parents: [], at: 2000 },
      { id: "b".repeat(64), parents: ["a".repeat(64)], at: 1000 },
      { id: "c".repeat(64), parents: ["b".repeat(64)], at: 3000 },
    ]);
    expect(flagsOf(p, p.byId.get("b".repeat(64)) ?? fail()).inversion).toBe(true);
    expect(flagsOf(p, p.byId.get("c".repeat(64)) ?? fail()).inversion).toBe(false);
  });

  it("excludes events with unknown receipt time from a received cut instead of guessing", async () => {
    const { kernel } = await run(
      Array.from({ length: 10 }, (_, i) => ({
        who: i % 3,
        action: i,
        target: i,
        choice: i,
        sync: true,
      })),
    );
    const all = kernel.linearized();
    const receipts = new Map<string, number | null>(
      all.map((e, i) => [e.id, i < 5 ? null : 1000 + i] as const),
    );
    const { ledger } = replayer(kernel, {}, receipts);
    const cut = resolveCut(ledger, { kind: "received", t: 1_000_000 });
    expect(cut.unknownReceipt).toBe(5);
    expect(cut.events.length).toBe(all.length - 5);
    expect(cut.semantics.note).toMatch(/unknown receipt/);
  });
});

describe("receipt recorder", () => {
  it("marks pre-existing events unknown, stamps later ones, and survives a restart", async () => {
    const { anchor, replicas } = await world();
    const store = new MemoryTimeMachineStore();
    let now = 10_000;
    const rec = new ReceiptRecorder(anchor, store, () => now);
    const initial = anchor.linearized().length;
    expect(await rec.observe()).toBe(initial);
    expect([...rec.receipts().values()].filter((v) => v === null).length).toBe(initial);
    expect(rec.recordingSince()).toBe(10_000);
    now = 20_000;
    await replicas[0]?.append({
      type: "asset.registered",
      aggregate: { type: "asset", id: "asset-r" },
      payload: { name: "R", kind: "pump", siteId: "site-1" },
    });
    await sync(replicas[0] ?? fail(), anchor);
    expect(await rec.observe()).toBe(1);
    const newest = anchor.linearized().at(-1) ?? fail();
    const second = new ReceiptRecorder(anchor, store, () => 30_000);
    const loaded = await second.load();
    expect(loaded.get(newest.id)).toBe(20_000);
    expect(await second.observe()).toBe(0);
    expect(loaded.has(BASELINE_KEY)).toBe(true);
  });
});

describe("authority as of a cut", () => {
  it("shows roles in the cut's causal past and highlights events later classified SUSPECT", async () => {
    const { anchor, replicas } = await world();
    const ana = replicas[0] ?? fail();
    // Anchor removes ana while ana, offline, keeps working: ana's new event is concurrent with the removal.
    await anchor.append({
      type: "workspace.device.removed",
      aggregate: { type: "workspace", id: WS },
      payload: { device: MEMBERS[0]?.signer.deviceId ?? "", reason: "lost device" },
    });
    await ana.append({
      type: "asset.registered",
      aggregate: { type: "asset", id: "asset-s" },
      payload: { name: "S", kind: "pump", siteId: "site-1" },
    });
    await sync(ana, anchor);
    const { ledger, replayer: r } = replayer(anchor);
    const suspect = ledger.events.filter((e) => e.status === "SUSPECT");
    expect(suspect.length).toBeGreaterThan(0);

    const before = r.resolve({
      kind: "position",
      k: ledger.events.findIndex((e) => e.event.header.type === "workspace.device.removed"),
    });
    const auth0 = authorityAt(before, ANCHORS);
    expect(auth0.members.find((m) => m.device === MEMBERS[0]?.signer.deviceId)?.state).toBe(
      "member",
    );

    const full = r.resolve({ kind: "position", k: ledger.events.length });
    const auth1 = authorityAt(full, ANCHORS);
    expect(auth1.members.find((m) => m.device === MEMBERS[0]?.signer.deviceId)?.state).toBe(
      "removed",
    );
    expect(auth1.members[0]?.state).toBe("anchor");
    expect(auth1.suspectEvents.map((s) => s.id)).toEqual(suspect.map((s) => s.id));

    // Default view excludes SUSPECT events; "as believed then" includes them.
    expect(
      r
        .stateAt(full)
        .rows("rm_assets")
        .some((a) => a.id === "asset-s"),
    ).toBe(false);
    expect(
      r
        .stateAt(r.resolve({ kind: "position", k: ledger.events.length }, "include"))
        .rows("rm_assets")
        .some((a) => a.id === "asset-s"),
    ).toBe(true);
    expect(r.head().stateHash()).toBe(anchor.stateHash());
  });
});

function fail(): never {
  throw new Error("fixture missing");
}

function fakeLedger(specs: { id: string; parents: string[]; at: number }[]) {
  const byId = new Map<string, never>();
  const events = specs.map((s, i) => ({
    id: s.id,
    parents: s.parents,
    occurredAt: s.at,
    occurredSource: "payload.at" as const,
    observedAt: s.at,
    receivedAt: null,
    linIndex: i,
  }));
  for (const e of events) byId.set(e.id, e as never);
  return { byId, events } as never as Parameters<typeof flagsOf>[0];
}
