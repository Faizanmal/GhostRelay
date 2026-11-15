import { describe, expect, it } from "vitest";
import { b64uEncode } from "./codec";
import {
  headerId,
  payloadDigest,
  signHeader,
  type EventHeader,
  type SignedEvent,
} from "./envelope";
import { KernelError } from "./kernel";
import { ANCHOR, WS, bootstrap, exchange, member, openKernel, seedSigner } from "./test-support";

const OPERATOR = member(1, ["operator"]);
const FIELD = member(2, ["field"]);
const VIEWER = member(3, ["viewer"]);

async function world() {
  const { anchor, events } = await bootstrap([OPERATOR, FIELD, VIEWER]);
  const op = await openKernel(OPERATOR);
  const field = await openKernel(FIELD);
  await op.ingest(events);
  await field.ingest(events);
  return { anchor, op, field, genesis: events };
}

const registerPump = {
  type: "asset.registered",
  aggregate: { type: "asset", id: "pump-1" },
  payload: { name: "Pump 1", kind: "pump", siteId: "site-1" },
};

/** Hand-craft an event with full control over the header (for attack cases). */
async function forge(
  signerSeed: number,
  actor: string,
  base: Partial<EventHeader>,
  payload: Record<string, never> | Record<string, string | number | null>,
): Promise<SignedEvent> {
  const s = seedSigner(signerSeed);
  const header = {
    v: 1,
    ws: WS,
    dev: s.deviceId,
    actor,
    seq: 1,
    prev: null,
    deps: [],
    lamport: 1,
    wall: 0,
    agg: { type: "workspace", id: WS },
    type: "workspace.renamed",
    schema: 1,
    payloadDigest: payloadDigest(payload),
    ...base,
  } as EventHeader;
  return signHeader(header, payload, s);
}

describe("authorization in the causal past", () => {
  it("accepts admitted members and quarantines strangers, wrong actors and insufficient roles", async () => {
    const { anchor, op, genesis } = await world();
    const ev = await op.append(registerPump);
    expect((await anchor.ingest([ev]))[0]?.result).toBe("accepted");

    const stranger = await forge(
      55,
      "user-x",
      { deps: [genesis.at(-1)?.id ?? ""], lamport: (genesis.at(-1)?.header.lamport ?? 0) + 1 },
      { name: "Hijack" },
    );
    expect((await anchor.ingest([stranger]))[0]).toMatchObject({
      result: "quarantined",
      reason: "unauthorized",
    });

    // The operator's device signing as a different principal.
    const spoof = await forge(
      101,
      "user-anchor",
      { seq: 2, prev: ev.id, lamport: ev.header.lamport + 1 },
      { name: "Spoof" },
    );
    expect((await anchor.ingest([spoof]))[0]).toMatchObject({
      result: "quarantined",
      reason: "unauthorized",
    });

    const viewer = await openKernel(VIEWER);
    await viewer.ingest(genesis);
    await expect(viewer.append(registerPump)).rejects.toMatchObject({ code: "AuthzError" });
    expect(viewer.status().events).toBe(genesis.length); // nothing appended
  });

  it("lets field staff lock an asset out but only operators restore it", async () => {
    const { op, field } = await world();
    await field.ingest([await op.append(registerPump)]);
    await field.append({
      type: "asset.status.set",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { status: "out_of_service", reason: "leak" },
    });
    await expect(
      field.append({
        type: "asset.status.set",
        aggregate: { type: "asset", id: "pump-1" },
        payload: { status: "operational", reason: "fixed?" },
      }),
    ).rejects.toThrow(KernelError);
    expect(field.get("rm_assets", "pump-1")?.["status"]).toBe("out_of_service");
  });

  it("only owners admit owners", async () => {
    const admin = member(9, ["admin"]);
    const { events } = await bootstrap([admin]);
    const k = await openKernel(admin);
    await k.ingest(events);
    await expect(
      k.append({
        type: "workspace.device.admitted",
        aggregate: { type: "workspace", id: WS },
        payload: { device: seedSigner(77).deviceId, actor: "u77", roles: ["owner"], label: "x" },
      }),
    ).rejects.toMatchObject({ code: "AuthzError" });
  });
});

describe("chain, dependencies and lamport", () => {
  it("buffers out-of-order events and releases them when dependencies arrive", async () => {
    const { anchor, op } = await world();
    const a = await op.append(registerPump);
    const b = await op.append({
      type: "asset.renamed",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { name: "Pump A" },
    });
    expect((await anchor.ingest([b]))[0]).toMatchObject({ result: "pending", reason: "chain-gap" });
    const out = await anchor.ingest([a]);
    expect(out[0]?.result).toBe("accepted");
    expect(anchor.eventStatus(b.id)).toBe("VALID");
    expect(anchor.status().pending).toBe(0);
    expect(anchor.get("rm_assets", "pump-1")?.["name"]).toBe("Pump A");
  });

  it("rejects an inflated lamport timestamp (no sorting last by fiat)", async () => {
    const { genesis } = await world();
    const anchor = await openKernel(ANCHOR);
    await anchor.ingest(genesis);
    const last = genesis.at(-1);
    const inflated = await forge(
      1,
      ANCHOR.actor,
      { seq: (last?.header.seq ?? 0) + 1, prev: last?.id ?? null, lamport: 1000 },
      { name: "Late" },
    );
    expect((await anchor.ingest([inflated]))[0]).toMatchObject({
      result: "quarantined",
      reason: "bad-lamport",
    });
  });

  it("detects equivocation and marks the device's later events suspect (P-TAMP-3)", async () => {
    const { anchor, op, genesis } = await world();
    const honest = await op.append(registerPump);
    const last = genesis.at(-1);
    // Same device, same seq, different content.
    const forked = await forge(
      101,
      OPERATOR.actor,
      {
        seq: honest.header.seq,
        prev: honest.header.prev,
        deps: honest.header.deps,
        lamport: honest.header.lamport,
        agg: { type: "asset", id: "pump-2" },
        type: "asset.registered",
      },
      { name: "Ghost pump", kind: "pump", siteId: "site-1" },
    );
    expect(last).toBeDefined();
    await anchor.ingest([honest]);
    expect((await anchor.ingest([forked]))[0]).toMatchObject({
      result: "quarantined",
      reason: "equivocation",
    });
    expect(anchor.status().equivocatingDevices).toEqual([OPERATOR.signer.deviceId]);
    expect(anchor.eventStatus(honest.id)).toBe("SUSPECT");
    expect(anchor.get("rm_assets", "pump-1")).toBeUndefined(); // suspect events never reach read models (P-AUTHZ-2)
  });

  it("treats duplicates and foreign-workspace events correctly", async () => {
    const { anchor, op } = await world();
    const e = await op.append(registerPump);
    const first = await anchor.ingest([e, e]);
    expect(first.map((o) => o.result)).toEqual(["accepted", "duplicate"]);
    const before = anchor.stateHash();
    expect((await anchor.ingest([e]))[0]?.result).toBe("duplicate");
    expect(anchor.stateHash()).toBe(before);
    const foreign = await forge(
      1,
      ANCHOR.actor,
      { ws: "other-ws", agg: { type: "workspace", id: "other-ws" } },
      { name: "x" },
    );
    expect((await anchor.ingest([foreign]))[0]?.reason).toBe("foreign-workspace");
  });
});

describe("revocation: deny-overrides and suspicion", () => {
  it("events concurrent with a removal become SUSPECT; events after it are INVALID", async () => {
    const { anchor, op } = await world();
    // Partition: the operator works while the anchor removes the device.
    const concurrent = await op.append(registerPump);
    await anchor.append({
      type: "workspace.device.removed",
      aggregate: { type: "workspace", id: WS },
      payload: { device: OPERATOR.signer.deviceId, reason: "lost" },
    });
    const out = await anchor.ingest([concurrent]);
    expect(out[0]).toMatchObject({ result: "accepted", status: "SUSPECT" });
    expect(anchor.get("rm_assets", "pump-1")).toBeUndefined();

    // The operator receives the removal; anything it signs afterwards is unauthorized.
    await exchange(anchor, op);
    expect(op.eventStatus(concurrent.id)).toBe("SUSPECT");
    await expect(
      op.append({
        type: "asset.renamed",
        aggregate: { type: "asset", id: "pump-1" },
        payload: { name: "x" },
      }),
    ).rejects.toMatchObject({ code: "AuthzError" });
    expect(op.stateHash()).toBe(anchor.stateHash());
  });

  it("a removal that arrives late rewinds projections that already used the device's events", async () => {
    const { anchor, op, field } = await world();
    const reg = await op.append(registerPump);
    await field.ingest([reg]);
    expect(field.get("rm_assets", "pump-1")).toBeDefined();
    await anchor.append({
      type: "workspace.device.removed",
      aggregate: { type: "workspace", id: WS },
      payload: { device: OPERATOR.signer.deviceId, reason: "stolen" },
    });
    await field.ingest(anchor.missingFor(field.frontier()));
    expect(field.get("rm_assets", "pump-1")).toBeUndefined();
    expect(field.status().rewinds).toBeGreaterThan(0);
  });
});

describe("schema validation and event migrations", () => {
  it("upcasts task.created v1 payloads to v2 at read time without rewriting the event (P-REPL-5)", async () => {
    const { anchor, op, genesis } = await world();
    const last = op.linearized().at(-1);
    const v1Payload = { title: "Legacy task", site: "site-1" };
    const v1 = await forge(
      101,
      OPERATOR.actor,
      {
        seq: 1,
        prev: null,
        deps: [last?.id ?? ""],
        lamport: (last?.header.lamport ?? 0) + 1,
        agg: { type: "task", id: "t-legacy" },
        type: "task.created",
        schema: 1,
      },
      v1Payload,
    );
    expect(genesis.length).toBeGreaterThan(0);
    expect((await anchor.ingest([v1]))[0]?.result).toBe("accepted");
    expect(anchor.get("rm_tasks", "t-legacy")).toMatchObject({
      siteId: "site-1",
      priority: "normal",
      assetId: null,
      schema: 1,
    });
    expect(anchor.linearized().find((e) => e.id === v1.id)?.payload).toEqual(v1Payload);
  });

  it("quarantines invalid payloads and stores unknown future types without projecting them", async () => {
    const { anchor, genesis } = await world();
    const last = genesis.at(-1);
    const base = {
      seq: (last?.header.seq ?? 0) + 1,
      prev: last?.id ?? null,
      lamport: (last?.header.lamport ?? 0) + 1,
    };
    const bad = await forge(
      1,
      ANCHOR.actor,
      { ...base, agg: { type: "task", id: "t1" }, type: "task.created", schema: 2 },
      { title: "", siteId: "s", assetId: null, priority: "urgent" },
    );
    expect((await anchor.ingest([bad]))[0]).toMatchObject({
      result: "quarantined",
      reason: "schema",
    });
    const future = await forge(
      1,
      ANCHOR.actor,
      { ...base, agg: { type: "task", id: "t1" }, type: "task.escalated", schema: 1 },
      { level: 3 },
    );
    expect((await anchor.ingest([future]))[0]?.result).toBe("accepted");
    expect(anchor.get("rm_tasks", "t1")).toBeUndefined();
  });
});

describe("no last-write-wins for operational decisions", () => {
  it("concurrent asset status decisions resolve to the most restrictive and flag a conflict", async () => {
    const { anchor, op, field } = await world();
    await exchange(op, field);
    const reg = await op.append(registerPump);
    await field.ingest([reg]);
    await op.append({
      type: "asset.status.set",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { status: "operational", reason: "inspected" },
    });
    await field.append({
      type: "asset.status.set",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { status: "out_of_service", reason: "smoke" },
    });
    await exchange(op, field);
    for (const k of [op, field]) {
      expect(k.get("rm_assets", "pump-1")).toMatchObject({
        status: "out_of_service",
        statusConflict: true,
      });
    }
    // A decision that has both candidates in its causal past resolves the conflict.
    await op.append({
      type: "asset.status.set",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { status: "operational", reason: "smoke was steam" },
    });
    await exchange(op, field);
    expect(field.get("rm_assets", "pump-1")).toMatchObject({
      status: "operational",
      statusConflict: false,
    });
    expect(anchor).toBeDefined();
  });

  it("concurrent inspection results become disputed and block close-out", async () => {
    const { op } = await world();
    const op2m = member(4, ["operator"]);
    const { anchor, events } = await bootstrap([OPERATOR, op2m]);
    const a = await openKernel(OPERATOR);
    const b = await openKernel(op2m);
    await a.ingest(events);
    await b.ingest(events);
    await a.append({
      type: "inspection.scheduled",
      aggregate: { type: "inspection", id: "insp-1" },
      payload: { assetId: "pump-1", title: "Annual" },
    });
    await exchange(a, b);
    await a.append({
      type: "inspection.result.decided",
      aggregate: { type: "inspection", id: "insp-1" },
      payload: { result: "pass", basis: "" },
    });
    await b.append({
      type: "inspection.result.decided",
      aggregate: { type: "inspection", id: "insp-1" },
      payload: { result: "fail", basis: "crack" },
    });
    await exchange(a, b);
    await a.append({
      type: "inspection.closed",
      aggregate: { type: "inspection", id: "insp-1" },
      payload: {},
    });
    expect(a.get("rm_inspections", "insp-1")).toMatchObject({
      state: "disputed",
      result: null,
      rejectedCount: 1,
    });
    expect(anchor.status().events).toBeGreaterThan(0);
    expect(op.status().events).toBeGreaterThan(0);
  });

  it("concurrent assignments are kept as a conflict, and stale transitions are rejected, not applied", async () => {
    const { op } = await world();
    const op2m = member(5, ["operator"]);
    const { events } = await bootstrap([OPERATOR, op2m]);
    const a = await openKernel(OPERATOR);
    const b = await openKernel(op2m);
    await a.ingest(events);
    await b.ingest(events);
    await a.append({
      type: "task.created",
      aggregate: { type: "task", id: "t1" },
      payload: { title: "Fix valve", siteId: "site-1", assetId: null, priority: "high" },
    });
    await exchange(a, b);
    await a.append({
      type: "task.assigned",
      aggregate: { type: "task", id: "t1" },
      payload: { assignee: "maria" },
    });
    await b.append({
      type: "task.assigned",
      aggregate: { type: "task", id: "t1" },
      payload: { assignee: "omar" },
    });
    await a.append({
      type: "task.status.changed",
      aggregate: { type: "task", id: "t1" },
      payload: { from: "assigned", to: "in_progress", note: "" },
    });
    await b.append({
      type: "task.status.changed",
      aggregate: { type: "task", id: "t1" },
      payload: { from: "assigned", to: "cancelled", note: "duplicate" },
    });
    await exchange(a, b);
    const row = a.get("rm_tasks", "t1");
    expect(row).toMatchObject({
      assignee: null,
      assignmentConflict: true,
      rejectedCount: 1,
      statusConflict: true,
    });
    expect((row?.["assignees"] as { v: string }[]).map((c) => c.v).sort()).toEqual([
      "maria",
      "omar",
    ]);
    expect(b.stateHash()).toBe(a.stateHash());
    expect(op).toBeDefined();
  });
});

describe("helpers", () => {
  it("event ids are content addresses", async () => {
    const e = await forge(1, ANCHOR.actor, {}, { name: "x" });
    expect(e.id).toBe(headerId(e.header));
    expect(b64uEncode(new Uint8Array(32)).length).toBe(43);
  });
});
