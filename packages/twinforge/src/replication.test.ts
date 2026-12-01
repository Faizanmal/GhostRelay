import { asText } from "@ghostrelay/kernel/core";
/**
 * Multi-node properties: projector determinism under any delivery order, per-property conflict history,
 * alert deduplication across nodes (R4.4), trigger deny-overrides, and history reconstruction (R7.5).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Kernel } from "@ghostrelay/kernel/core";
import type { TwinCommand } from "./commands";
import { TWIN_TABLES } from "./projector";
import { reconstructAt, timeline } from "./history";
import { buildModel } from "./model";
import {
  driver,
  founder,
  node,
  seedDemo,
  signer,
  sync,
  twinRegistry,
  type Node,
} from "./test-support";

const BOB = { signer: signer(2), actor: "bob" };
const CARA = { signer: signer(3), actor: "cara" };

const twinTables = (k: Pick<Kernel, "rows">) =>
  JSON.stringify(
    Object.fromEntries(
      [...TWIN_TABLES, "tw_edge_refs"].map((t) => [
        t,
        k.rows(t).sort((a, b) => (a.id < b.id ? -1 : 1)),
      ]),
    ),
  );

async function trio(): Promise<Node[]> {
  const a = await founder([
    { ...BOB, roles: ["operator"] },
    { ...CARA, roles: ["operator"] },
  ]);
  const b = await node(BOB.signer, BOB.actor);
  const c = await node(CARA.signer, CARA.actor);
  await sync(a.kernel, b.kernel);
  await sync(a.kernel, c.kernel);
  return [a, b, c];
}

const base: TwinCommand[] = [
  {
    op: "entity.define",
    entityId: "zone-1",
    kind: "zone",
    name: "Zone",
    tag: "Z-1",
    zoneId: null,
    position: { x: 0, y: 0, z: 0 },
    rotationDeg: 0,
    model: "zone",
    criticality: "low",
    props: { width: 10000, depth: 10000, purpose: "test" },
    streams: [],
    physicalAssetId: null,
  },
  ...["a", "b", "c", "d"].map((x): TwinCommand => ({
    op: "entity.define",
    entityId: `dr-${x}`,
    kind: "drive",
    name: `Drive ${x}`,
    tag: `DR-${x.toUpperCase()}`,
    zoneId: "zone-1",
    position: { x: 1000, y: 0, z: 1000 },
    rotationDeg: 0,
    model: "drive",
    criticality: "high",
    props: {},
    streams: [{ streamId: `dr-${x}.vibration`, metric: "vibration", via: null }],
    physicalAssetId: null,
  })),
];

const ids = ["dr-a", "dr-b", "dr-c", "dr-d"];
const arbOp = fc.oneof(
  fc.record({
    op: fc.constant("entity.place" as const),
    entityId: fc.constantFrom(...ids),
    position: fc.record({
      x: fc.integer({ min: -9000, max: 9000 }),
      y: fc.constant(0),
      z: fc.integer({ min: -9000, max: 9000 }),
    }),
    rotationDeg: fc.integer({ min: 0, max: 359 }),
  }),
  fc.record({
    op: fc.constant("entity.update" as const),
    entityId: fc.constantFrom(...ids),
    field: fc.constant("name" as const),
    value: fc.string({ minLength: 1, maxLength: 10 }).map((s) => s.replace(/\s/g, "x") || "x"),
  }),
  fc.record({
    op: fc.constant("entity.update" as const),
    entityId: fc.constantFrom(...ids),
    field: fc.constant("criticality" as const),
    value: fc.constantFrom("low", "medium", "high", "critical"),
  }),
  fc
    .tuple(
      fc.constantFrom(...ids),
      fc.constantFrom("depends_on", "powered_by", "feeds", "backs_up"),
      fc.constantFrom(...ids),
    )
    .filter(([s, , d]) => s !== d)
    .map(([src, rel, dst]) => ({
      op: "relationship.define" as const,
      src,
      rel: rel as "depends_on",
      dst,
    })),
  fc.record({
    op: fc.constant("entity.retire" as const),
    entityId: fc.constantFrom(...ids),
    reason: fc.constant("test"),
  }),
);

describe("replication", () => {
  it("replicas converge on identical twin tables for any interleaving and delivery order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 2 }), arbOp, fc.integer({ min: 0, max: 5 })), {
          minLength: 1,
          maxLength: 18,
        }),
        fc.array(fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 })), {
          maxLength: 8,
        }),
        async (ops, syncs) => {
          const nodes = await trio();
          const [a] = nodes as [Node, Node, Node];
          for (const c of base) await a.run(c);
          for (const n of nodes.slice(1)) await sync(a.kernel, n.kernel);
          let step = 0;
          for (const [who, op, at] of ops) {
            const n = nodes[who]!;
            n.clock.now += 1000 + at;
            await n.run(op).catch(() => undefined); // preconditions may reject (retired, duplicates)
            const s = syncs[step++ % Math.max(1, syncs.length)];
            if (s && s[0] !== s[1]) await sync(nodes[s[0]]!.kernel, nodes[s[1]]!.kernel);
          }
          for (let round = 0; round < 2; round++)
            for (const x of nodes)
              for (const y of nodes) if (x !== y) await sync(x.kernel, y.kernel);
          const hashes = nodes.map((n) => twinTables(n.kernel));
          expect(new Set(hashes).size).toBe(1);
          // History reconstruction at the end equals the live projection on every replica.
          for (const n of nodes) {
            const tl = timeline(n.kernel, twinRegistry());
            expect(twinTables(reconstructAt(tl, Number.MAX_SAFE_INTEGER))).toBe(
              twinTables(n.kernel),
            );
          }
        },
      ),
      { numRuns: 25 },
    );
  }, 600_000);

  it("concurrent edits of one property keep the overridden value in history and flag the conflict", async () => {
    const [a, b] = (await trio()) as [Node, Node, Node];
    for (const c of base) await a.run(c);
    await sync(a.kernel, b.kernel);
    await a.run({ op: "entity.update", entityId: "dr-a", field: "name", value: "Alpha" });
    await b.run({ op: "entity.update", entityId: "dr-a", field: "name", value: "Bravo" });
    await sync(a.kernel, b.kernel);
    await sync(b.kernel, a.kernel);
    const ra = a.kernel.get("tw_entities", "dr-a");
    expect(ra?.["conflicts"]).toEqual(["name"]);
    expect(twinTables(a.kernel)).toBe(twinTables(b.kernel));
    const history = ra?.["history"] as { op: string; overrode: { value: string }[] }[];
    const overridden = history.flatMap((h) => h.overrode.map((o) => o.value));
    expect(overridden.length).toBe(1);
    expect(["Alpha", "Bravo"]).toContain(overridden[0]);
    expect(["Alpha", "Bravo"]).toContain(ra?.["name"]);
    // A later edit that saw both resolves the conflict.
    await a.run({ op: "entity.update", entityId: "dr-a", field: "name", value: "Charlie" });
    expect(a.kernel.get("tw_entities", "dr-a")?.["conflicts"]).toEqual([]);
  }, 120_000);

  it("retiring a referenced entity warns and hides its relationships without deleting them", async () => {
    const [a] = (await trio()) as [Node, Node, Node];
    for (const c of base) await a.run(c);
    await a.run({ op: "relationship.define", src: "dr-a", rel: "powered_by", dst: "dr-b" });
    await a.run({ op: "entity.retire", entityId: "dr-b", reason: "replaced" });
    const row = a.kernel.get("tw_entities", "dr-b");
    expect(String((row?.["warnings"] as string[])[0])).toMatch(/referenced by 1 relationship/);
    const m = buildModel(a.kernel);
    expect(m.edges).toEqual([]);
    expect(m.hiddenEdges.map((e) => e.id)).toEqual(["powered_by:dr-a:dr-b"]);
    expect(a.kernel.get("tw_edges", "powered_by:dr-a:dr-b")?.["removed"]).toBe(false);
  }, 120_000);

  it("a rejection concurrent with an approval prevails (deny-overrides)", async () => {
    const [a, b] = (await trio()) as [Node, Node, Node];
    await seedDemo(a);
    await a.run({
      op: "scenario.schedule",
      scenario: "recoverable_failure",
      targetId: "mcc-b",
      startTick: 30,
      durationTicks: 200,
    });
    await driver(a).run(0, 120);
    const trg = a.kernel.rows("tw_triggers")[0];
    expect(trg?.["entityId"]).toBe("mcc-b");
    await sync(a.kernel, b.kernel);
    await a.run({ op: "trigger.decide", triggerId: String(trg?.id), decision: "approve" });
    await b.run({
      op: "trigger.decide",
      triggerId: String(trg?.id),
      decision: "reject",
      note: "already fixed",
    });
    await sync(a.kernel, b.kernel);
    await sync(b.kernel, a.kernel);
    for (const n of [a, b]) {
      const row = n.kernel.get("tw_triggers", String(trg?.id));
      expect(row?.["status"]).toBe("rejected");
      expect(row?.["conflict"]).toBe(true);
    }
  }, 300_000);
});

describe("alert deduplication across nodes", () => {
  it("two nodes observing the same simulated streams record each alert once", async () => {
    const [a, b] = (await trio()) as [Node, Node, Node];
    await seedDemo(a);
    await a.run({
      op: "scenario.schedule",
      scenario: "recoverable_failure",
      targetId: "mcc-a",
      startTick: 30,
      durationTicks: 150,
    });
    await sync(a.kernel, b.kernel);
    // Each node runs its own engine over its own copy of the same deterministic streams.
    await driver(a).run(0, 420);
    await driver(b).run(0, 420);
    const keysA = a.kernel
      .rows("tw_alerts")
      .map((r) => r.id)
      .sort();
    const keysB = b.kernel
      .rows("tw_alerts")
      .map((r) => r.id)
      .sort();
    expect(keysA.length).toBeGreaterThan(5);
    expect(keysB).toEqual(keysA);
    await sync(a.kernel, b.kernel);
    await sync(b.kernel, a.kernel);
    const merged = a.kernel.rows("tw_alerts");
    expect(merged.map((r) => r.id).sort()).toEqual(keysA);
    expect(
      merged
        .filter((r) => r["open"] === true)
        .map((r) => `${asText(r["ruleId"])} ${asText(r["entityId"])}`),
    ).toEqual([]);
    expect(merged.every((r) => Number(r["duplicates"]) === 1)).toBe(true);
    expect(merged.every((r) => (r["observers"] as string[]).length === 2)).toBe(true);
    expect(twinTables(a.kernel)).toBe(twinTables(b.kernel));
    // Both nodes proposed the same root-cause trigger; it exists once.
    expect(a.kernel.rows("tw_triggers").map((t) => t["entityId"])).toEqual(["mcc-a"]);
  }, 600_000);
});

describe("historical reconstruction", () => {
  it("alerts are open at T exactly when raisedAt ≤ T < clearedAt, and positions follow placements", async () => {
    const [a] = (await trio()) as [Node, Node, Node];
    await seedDemo(a);
    await a.run({
      op: "scenario.schedule",
      scenario: "degradation",
      targetId: "dr-03",
      startTick: 20,
      durationTicks: 600,
    });
    const d = driver(a);
    await d.run(0, 300);
    a.clock.now = d.sim.timeOf(300);
    await a.run({
      op: "entity.place",
      entityId: "cmp-01",
      position: { x: 30_000, y: 0, z: -20_000 },
      rotationDeg: 90,
    });
    await d.run(301, 760);
    const tl = timeline(a.kernel, twinRegistry());
    const alerts = a.kernel.rows("tw_alerts");
    expect(alerts.length).toBeGreaterThan(3);
    for (const tick of [10, 150, 299, 301, 450, 600, 700, 759]) {
      const T = d.sim.timeOf(tick);
      const view = reconstructAt(tl, T);
      for (const al of alerts) {
        const raised = Number(al["raisedAt"]);
        const cleared = al["clearedAt"] === null ? Infinity : Number(al["clearedAt"]);
        const shouldBeOpen = raised <= T && T < cleared;
        const row = view.get("tw_alerts", al.id);
        expect(row?.["open"] === true, `${asText(al["ruleId"])} at tick ${String(tick)}`).toBe(
          shouldBeOpen,
        );
      }
      const cmp = view.get("tw_entities", "cmp-01")?.["position"] as { x: number } | undefined;
      expect(cmp?.x).toBe(tick >= 300 ? 30_000 : 37_500);
    }
  }, 300_000);
});
