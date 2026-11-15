/**
 * Property and unit tests for the FieldOps domain rules: convergence of the fieldops projection under random
 * concurrent operations and delivery orders, safety invariants (separation of duties, valid states), OR-set
 * team membership, template version conflicts, answer conflicts blocking close-out, schema upcasting, day
 * arithmetic and asset QR payloads.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Kernel, KernelError, MemoryPersistence, type SignedEvent } from "@ghostrelay/kernel/core";
import { FieldOpsError, execute, type Command } from "./commands";
import { addDays, daysBetween, formatDay, isDay, parseDay, startOfWeek, weekday } from "./days";
import { PRIORITIES, WORKORDER_STATES } from "./events";
import { assetQrPayload, parseAssetQr } from "./qr";
import { fieldOpsConflicts, inspectionView } from "./queries";
import { FOUNDER, WS, anchors, founder, replica, signer, type Replica } from "./test-support";

const BEA = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const CAI = { signer: signer(3), actor: "cai", roles: ["field" as const] };
const DAN = { signer: signer(4), actor: "dan", roles: ["operator" as const] };

async function tryRun(r: Replica, c: Command): Promise<void> {
  try {
    await execute(r.ctx, c);
  } catch (error) {
    if (!(error instanceof FieldOpsError) && !(error instanceof KernelError)) throw error;
  }
}

function shuffle<T>(xs: readonly T[], seed: number): T[] {
  const out = xs.slice();
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function at(rs: readonly Replica[], i: number): Replica {
  const r = rs[i];
  if (!r) throw new Error(`no replica ${String(i)}`);
  return r;
}

async function world() {
  const f = await founder([BEA, CAI, DAN]);
  await f.run({
    op: "asset.register",
    assetId: "a1",
    name: "Valve 1",
    kind: "valve",
    siteId: "site-north",
  });
  await f.run({ op: "team.define", teamId: "t1", name: "Crew", siteId: null });
  await f.run({
    op: "template.define",
    templateId: "tp",
    name: "Valve check",
    assetKind: "valve",
    everyDays: 7,
    items: [
      { itemId: "ok", label: "Operates", kind: "check", required: true },
      { itemId: "turns", label: "Turns", kind: "number", required: false, min: 0, max: 40 },
    ],
  });
  await f.run({
    op: "inspection.schedule",
    inspectionId: "i1",
    assetId: "a1",
    templateId: "tp",
    dueDay: 20261120,
  });
  await f.run({
    op: "workorder.create",
    workOrderId: "w1",
    title: "Service valve",
    priority: "normal",
    assetId: "a1",
    dueDay: null,
    requiresApproval: true,
  });
  const b = await replica("b", BEA.signer, BEA.actor);
  const c = await replica("c", CAI.signer, CAI.actor);
  const d = await replica("d", DAN.signer, DAN.actor);
  for (const r of [b, c, d]) await r.kernel.ingest(f.kernel.linearized());
  return [f, b, c, d];
}

const opArb = fc.oneof(
  fc.record({ k: fc.constant("assign" as const), who: fc.constantFrom("bea", "cai", "dan", null) }),
  fc.record({ k: fc.constant("priority" as const), p: fc.constantFrom(...PRIORITIES) }),
  fc.record({ k: fc.constant("due" as const), n: fc.integer({ min: 0, max: 20 }) }),
  fc.record({ k: fc.constant("transition" as const), to: fc.constantFrom(...WORKORDER_STATES) }),
  fc.record({
    k: fc.constant("decide" as const),
    d: fc.constantFrom("approve" as const, "reject" as const),
  }),
  fc.record({
    k: fc.constant("team" as const),
    add: fc.boolean(),
    who: fc.constantFrom("bea", "cai"),
  }),
  fc.record({ k: fc.constant("passport" as const), v: fc.constantFrom("A", "B", "C") }),
  fc.record({ k: fc.constant("answer" as const), v: fc.boolean() }),
  fc.record({ k: fc.constant("forgeDecision" as const), d: fc.constantFrom("approve", "reject") }),
);

function command(op: { k: string } & Record<string, unknown>): Command {
  switch (op.k) {
    case "assign":
      return {
        op: "workorder.assign",
        workOrderId: "w1",
        assignee: op["who"] as string | null,
        teamId: null,
      };
    case "priority":
      return {
        op: "workorder.priority",
        workOrderId: "w1",
        priority: op["p"] as (typeof PRIORITIES)[number],
      };
    case "due":
      return {
        op: "workorder.reschedule",
        workOrderId: "w1",
        dueDay: addDays(20261114, op["n"] as number),
      };
    case "transition":
      return {
        op: "workorder.transition",
        workOrderId: "w1",
        to: op["to"] as (typeof WORKORDER_STATES)[number],
      };
    case "decide":
      return {
        op: "workorder.decide",
        workOrderId: "w1",
        decision: op["d"] as "approve" | "reject",
      };
    case "team":
      return {
        op: op["add"] ? "team.addMember" : "team.removeMember",
        teamId: "t1",
        member: op["who"] as string,
      };
    case "passport":
      return { op: "passport.update", assetId: "a1", field: "location", value: op["v"] as string };
    default:
      return {
        op: "inspection.answer",
        inspectionId: "i1",
        itemId: "ok",
        value: op["v"] as boolean,
      };
  }
}

describe("FieldOps projection properties", () => {
  it("replicas converge to identical state for any concurrent operations and delivery order, with safety invariants (property)", async () => {
    let runs = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.record({ r: fc.integer({ min: 0, max: 3 }), op: opArb }),
            fc.record({ from: fc.integer({ min: 0, max: 3 }), to: fc.integer({ min: 0, max: 3 }) }),
          ),
          { minLength: 5, maxLength: 40 },
        ),
        fc.integer({ min: 1, max: 1_000_000 }),
        async (steps, seed) => {
          runs++;
          const rs = await world();
          for (const step of steps) {
            if ("op" in step) {
              const r = at(rs, step.r);
              if (step.op.k === "forgeDecision") {
                // Bypass the command layer: the projection itself must enforce separation of duties.
                await r.kernel
                  .append({
                    type: "workorder.approval.decided",
                    aggregate: { type: "workorder", id: "w1" },
                    payload: { decision: step.op.d, note: "" },
                  })
                  .catch((e: unknown) => {
                    if (!(e instanceof KernelError)) throw e;
                  });
              } else await tryRun(r, command(step.op));
            } else {
              const from = at(rs, step.from);
              await at(rs, step.to).kernel.ingest(from.kernel.linearized());
            }
          }
          const union = new Map<string, SignedEvent>();
          for (const r of rs) for (const e of r.kernel.linearized()) union.set(e.id, e);
          for (const [i, r] of rs.entries())
            await r.kernel.ingest(shuffle([...union.values()], seed + i));
          const hashes = new Set(rs.map((r) => r.kernel.stateHash()));
          expect(hashes.size).toBe(1);
          for (const r of rs) {
            expect(r.kernel.status().pending).toBe(0);
            expect(r.kernel.status().quarantined).toBe(0);
            const w = r.kernel.get("fo_workorders", "w1");
            expect(WORKORDER_STATES).toContain(w?.["status"]);
            // Separation of duties: no applied approval by the person who completed the work or is assigned.
            for (const d of (w?.["decisions"] as
              { by: string; outcome: string; decision: string }[] | undefined) ?? []) {
              if (d.outcome.startsWith("applied") && d.decision === "approve")
                expect(d.by).not.toBe(w?.["completedBy"]);
            }
            for (const by of (w?.["approvedBy"] as string[] | undefined) ?? []) {
              expect(by).not.toBe(w?.["assignee"]);
              expect(by).not.toBe(w?.["completedBy"]);
            }
            if (w?.["status"] === "closed" && w["requiresApproval"] === true) {
              expect((w["history"] as { to: string }[]).some((h) => h.to === "approved")).toBe(
                true,
              );
            }
            const team = r.kernel.get("fo_teams", "t1");
            expect(team?.["memberList"]).toEqual(
              Object.keys((team?.["members"] as Record<string, unknown> | undefined) ?? {}).sort(),
            );
          }
          for (const r of rs) r.node.close();
        },
      ),
      { numRuns: 25 },
    );
    expect(runs).toBe(25);
  });

  it("team membership is an observed-remove set: a concurrent add survives a remove", async () => {
    const [f, b] = await world();
    if (!f || !b) throw new Error("world");
    await f.run({ op: "team.addMember", teamId: "t1", member: "cai" });
    await b.kernel.ingest(f.kernel.linearized());
    await b.run({ op: "team.removeMember", teamId: "t1", member: "cai" }); // saw the first add
    await f.run({ op: "team.addMember", teamId: "t1", member: "cai" }); // concurrent re-add
    await b.kernel.ingest(f.kernel.linearized());
    await f.kernel.ingest(b.kernel.linearized());
    for (const r of [f, b]) expect(r.kernel.get("fo_teams", "t1")?.["memberList"]).toEqual(["cai"]);
    await f.run({ op: "team.removeMember", teamId: "t1", member: "cai" }); // sees everything
    expect(f.kernel.get("fo_teams", "t1")?.["memberList"]).toEqual([]);
  });

  it("concurrent template versions with different content are not used until a new version is defined", async () => {
    const [f, b] = await world();
    if (!f || !b) throw new Error("world");
    const items = (label: string) => [
      { itemId: "x", label, kind: "check" as const, required: true },
    ];
    await f.run({
      op: "template.define",
      templateId: "tp",
      name: "Valve check",
      assetKind: "valve",
      everyDays: 7,
      items: items("A"),
    });
    await b.run({
      op: "template.define",
      templateId: "tp",
      name: "Valve check",
      assetKind: "valve",
      everyDays: 7,
      items: items("B"),
    });
    await f.kernel.ingest(b.kernel.linearized());
    const t = f.kernel.get("fo_templates", "tp");
    expect(t?.["conflictVersions"]).toEqual([2]);
    expect(t?.["current"]).toBe(1);
    expect(fieldOpsConflicts(f.kernel).some((c) => c.kind === "template version")).toBe(true);
    await f.run({
      op: "template.define",
      templateId: "tp",
      name: "Valve check",
      assetKind: "valve",
      everyDays: 7,
      items: items("C"),
    });
    expect(f.kernel.get("fo_templates", "tp")?.["current"]).toBe(3);
  });

  it("conflicting checklist answers block close-out until answered again with both in view", async () => {
    const [f, b] = await world();
    if (!f || !b) throw new Error("world");
    await f.run({ op: "inspection.answer", inspectionId: "i1", itemId: "ok", value: true });
    await b.run({ op: "inspection.answer", inspectionId: "i1", itemId: "ok", value: false });
    await f.kernel.ingest(b.kernel.linearized());
    expect(inspectionView(f.kernel, "i1")?.checklist[0]).toMatchObject({
      conflict: true,
      value: null,
    });
    await f.run({ op: "inspection.decide", inspectionId: "i1", result: "pass", basis: "" });
    await expect(f.run({ op: "inspection.close", inspectionId: "i1" })).rejects.toMatchObject({
      code: "PreconditionFailed",
    });
    await f.run({
      op: "inspection.answer",
      inspectionId: "i1",
      itemId: "ok",
      value: false,
      note: "re-checked",
    });
    await f.run({ op: "inspection.close", inspectionId: "i1" });
    expect(inspectionView(f.kernel, "i1")).toMatchObject({
      state: "closed",
      closedIncomplete: false,
    });
  });

  it("the projection refuses an approval by the person who completed the work, even when forged past the command layer", async () => {
    const [f] = await world();
    if (!f) throw new Error("world");
    await f.run({ op: "workorder.transition", workOrderId: "w1", to: "in_progress" });
    await f.run({ op: "workorder.transition", workOrderId: "w1", to: "completed" });
    await expect(
      f.run({ op: "workorder.decide", workOrderId: "w1", decision: "approve" }),
    ).rejects.toMatchObject({ code: "SeparationOfDuties" });
    await f.kernel.append({
      type: "workorder.approval.decided",
      aggregate: { type: "workorder", id: "w1" },
      payload: { decision: "approve", note: "" },
    });
    const w = f.kernel.get("fo_workorders", "w1");
    expect(w?.["status"]).toBe("completed");
    expect((w?.["rejected"] as { reason: string }[]).at(-1)?.reason).toMatch(
      /separation of duties/,
    );
    await expect(
      f.run({ op: "workorder.transition", workOrderId: "w1", to: "closed" }),
    ).rejects.toMatchObject({ code: "PreconditionFailed" });
  });

  it("upcasts kernel v2 tasks and v1 inspections written by devices without FieldOps", async () => {
    // Default kernel registry: task.created v2, inspection.scheduled v1.
    const plain = await Kernel.open({
      workspaceId: WS,
      persistence: new MemoryPersistence(),
      anchors: anchors(),
      signer: FOUNDER.signer,
      actor: FOUNDER.actor,
    });
    await plain.append({
      type: "workspace.created",
      aggregate: { type: "workspace", id: WS },
      payload: { name: "x" },
    });
    await plain.append({
      type: "workspace.site.defined",
      aggregate: { type: "workspace", id: WS },
      payload: { siteId: "s", name: "S" },
    });
    await plain.append({
      type: "asset.registered",
      aggregate: { type: "asset", id: "a" },
      payload: { name: "A", kind: "k", siteId: "s" },
    });
    await plain.append({
      type: "task.created",
      aggregate: { type: "task", id: "t" },
      payload: { title: "T", siteId: "s", assetId: null, priority: "low" },
    });
    await plain.append({
      type: "inspection.scheduled",
      aggregate: { type: "inspection", id: "i" },
      payload: { assetId: "a", title: "I" },
    });
    const fo = await replica("x", signer(9), "x");
    const outcomes = await fo.kernel.ingest(plain.linearized());
    expect(outcomes.every((o) => o.result === "accepted")).toBe(true);
    expect(fo.kernel.get("fo_task_meta", "t")).toMatchObject({ workOrderId: "", dueDay: null });
    expect(fo.kernel.get("rm_tasks", "t")?.["title"]).toBe("T");
    expect(inspectionView(fo.kernel, "i")).toMatchObject({
      templateId: null,
      checklist: [],
      dueDay: null,
    });
    fo.node.close();
  });
});

describe("days and QR payloads", () => {
  // Lower bound leaves room for -2000 days above the 1970 floor of isDay.
  const dayArb = fc
    .date({
      min: new Date(Date.UTC(1977, 0, 1)),
      max: new Date(Date.UTC(2200, 0, 1)),
      noInvalidDate: true,
    })
    .map((d) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate());

  it("day arithmetic round-trips (property)", () => {
    fc.assert(
      fc.property(dayArb, fc.integer({ min: -2000, max: 2000 }), (day, n) => {
        expect(isDay(day)).toBe(true);
        const later = addDays(day, n);
        expect(isDay(later)).toBe(true);
        expect(daysBetween(day, later)).toBe(n);
        expect(addDays(later, -n)).toBe(day);
        expect(parseDay(formatDay(day))).toBe(day);
        expect(weekday(startOfWeek(day))).toBe(0);
      }),
    );
    expect(isDay(20260229)).toBe(false);
    expect(isDay(20280229)).toBe(true);
    expect(parseDay("2026-13-01")).toBeNull();
  });

  it("asset QR payloads round-trip and refuse other workspaces and foreign codes", () => {
    const text = assetQrPayload(WS, "pump-7");
    expect(parseAssetQr(text, WS)).toEqual({ ok: true, workspaceId: WS, assetId: "pump-7" });
    expect(parseAssetQr(text, "other")).toEqual({
      ok: false,
      reason: "other-workspace",
      workspaceId: WS,
    });
    expect(parseAssetQr("GRQ1|abc|0|1|x|y").ok).toBe(false);
    expect(parseAssetQr("GRASSET1|ws|../etc").ok).toBe(false);
  });
});
