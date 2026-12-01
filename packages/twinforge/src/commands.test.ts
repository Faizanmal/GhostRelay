/** Editor command validation (R1, R8) and the human approval gate (R6.2). */
import { describe, expect, it } from "vitest";
import { executeTwin, type TwinCommand } from "./commands";
import { founder, node, signer, sync } from "./test-support";

const zone: TwinCommand = {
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
  props: { width: 1000, depth: 1000, purpose: "x" },
  streams: [],
  physicalAssetId: null,
};
const drive = (
  id: string,
  extra: Partial<Extract<TwinCommand, { op: "entity.define" }>> = {},
): TwinCommand => ({
  ...zone,
  entityId: id,
  kind: "drive",
  name: id,
  tag: id.toUpperCase(),
  zoneId: "zone-1",
  model: "drive",
  props: { ratedKw: 11 },
  streams: [{ streamId: `${id}.vibration`, metric: "vibration", via: null }],
  ...extra,
});

describe("twin commands", () => {
  it("validates against the kind schema", async () => {
    const n = await founder();
    await n.run(zone);
    await expect(
      n.run(
        drive("dr-1", { streams: [{ streamId: "dr-1.humidity", metric: "humidity", via: null }] }),
      ),
    ).rejects.toThrow(/cannot have a humidity stream/);
    await expect(n.run(drive("dr-1", { props: { color: "red" } }))).rejects.toThrow(
      /has no property color/,
    );
    await expect(n.run(drive("dr-1", { props: { ratedKw: "big" } }))).rejects.toThrow(
      /ratedKw must be int/,
    );
    await expect(n.run(drive("dr-1", { position: { x: 1.5, y: 0, z: 0 } }))).rejects.toThrow(
      /expected int/i,
    );
    await expect(n.run(drive("dr-1", { zoneId: "nowhere" }))).rejects.toThrow(/not found/);
    await n.run(drive("dr-1"));
    await expect(n.run(drive("dr-1"))).rejects.toThrow(/already exists/);
    await expect(
      n.run(
        drive("dr-2", {
          streams: [{ streamId: "dr-1.vibration", metric: "vibration", via: null }],
        }),
      ),
    ).rejects.toThrow(/already belongs/);
  });

  it("rejects self-loops, unknown endpoints, duplicates and edits of retired entities", async () => {
    const n = await founder();
    await n.run(zone);
    await n.run(drive("dr-1"));
    await n.run(drive("dr-2", { streams: [] }));
    await expect(
      n.run({ op: "relationship.define", src: "dr-1", rel: "depends_on", dst: "dr-1" }),
    ).rejects.toThrow(/itself/);
    await expect(
      n.run({ op: "relationship.define", src: "dr-1", rel: "depends_on", dst: "ghost" }),
    ).rejects.toThrow(/not found/);
    const rel = await n.run({
      op: "relationship.define",
      src: "dr-1",
      rel: "depends_on",
      dst: "dr-2",
    });
    await expect(
      n.run({ op: "relationship.define", src: "dr-1", rel: "depends_on", dst: "dr-2" }),
    ).rejects.toThrow(/already exists/);
    await n.run({ op: "relationship.remove", relationshipId: rel });
    await n.run({ op: "relationship.define", src: "dr-1", rel: "depends_on", dst: "dr-2" });
    await n.run({ op: "entity.retire", entityId: "dr-2", reason: "gone" });
    await expect(
      n.run({
        op: "entity.place",
        entityId: "dr-2",
        position: { x: 0, y: 0, z: 0 },
        rotationDeg: 0,
      }),
    ).rejects.toThrow(/retired/);
    await expect(
      n.run({ op: "entity.update", entityId: "dr-1", field: "criticality", value: "extreme" }),
    ).rejects.toThrow(/criticality/);
  });

  it("state assertions need a reason and a future expiry", async () => {
    const n = await founder();
    await n.run(zone);
    await n.run(drive("dr-1"));
    await expect(
      n.run({
        op: "state.assert",
        entityId: "dr-1",
        state: "maintenance",
        reason: "",
        expiresAt: n.clock.now + 1000,
      }),
    ).rejects.toThrow();
    await expect(
      n.run({
        op: "state.assert",
        entityId: "dr-1",
        state: "maintenance",
        reason: "bearing swap",
        expiresAt: n.clock.now - 1,
      }),
    ).rejects.toThrow(/future/);
    await n.run({
      op: "state.assert",
      entityId: "dr-1",
      state: "maintenance",
      reason: "bearing swap",
      expiresAt: n.clock.now + 60_000,
    });
    expect((n.kernel.get("tw_entities", "dr-1")?.["assertion"] as { state: string }).state).toBe(
      "maintenance",
    );
  });

  it("field devices may record alerts and proposals but only operators decide triggers (approval gate)", async () => {
    const fieldUser = { signer: signer(9), actor: "fred" };
    const a = await founder([{ ...fieldUser, roles: ["field"] }]);
    await a.run(zone);
    await a.run(drive("dr-1"));
    const f = await node(fieldUser.signer, fieldUser.actor);
    await sync(a.kernel, f.kernel);
    const key = "a".repeat(64);
    await f.kernel.append({
      type: "twin.trigger.proposed",
      aggregate: { type: "twin_trigger", id: "trg-1" },
      payload: {
        alertKey: key,
        entityId: "dr-1",
        workflow: "maintenance_workorder",
        title: "Inspect",
        priority: "high",
        rationale: "",
        simulated: true,
        at: 1,
      },
    });
    await expect(
      executeTwin(f.ctx, { op: "trigger.decide", triggerId: "trg-1", decision: "approve" }),
    ).rejects.toThrow(/not allowed|role|authoriz/i);
    await expect(
      f.run({
        op: "entity.place",
        entityId: "dr-1",
        position: { x: 0, y: 0, z: 0 },
        rotationDeg: 0,
      }),
    ).rejects.toThrow();
    await sync(f.kernel, a.kernel);
    await a.run({ op: "trigger.decide", triggerId: "trg-1", decision: "approve" });
    await expect(
      a.run({ op: "trigger.decide", triggerId: "trg-1", decision: "reject" }),
    ).rejects.toThrow(/already approved/);
    await a.run({
      op: "trigger.recordExecution",
      triggerId: "trg-1",
      effect: { type: "workorder", id: "wo-trg-1" },
    });
    expect(a.kernel.get("tw_triggers", "trg-1")?.["status"]).toBe("executed");
  });
});
