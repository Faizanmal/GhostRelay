/** The `agent` role (ADR 0027): exclusive at admission and unable to emit any built-in event type. */
import { describe, expect, it } from "vitest";
import { ANCHOR, WS, bootstrap, exchange, member, openKernel } from "./test-support";

describe("agent role", () => {
  it("cannot be combined with another role at admission", async () => {
    const { anchor } = await bootstrap([]);
    const agent = member(1, ["agent"]);
    await expect(
      anchor.append({
        type: "workspace.device.admitted",
        aggregate: { type: "workspace", id: WS },
        payload: {
          device: agent.signer.deviceId,
          actor: "mind",
          roles: ["agent", "operator"],
          label: "x",
        },
      }),
    ).rejects.toThrow(/not permitted/);
    await anchor.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: {
        device: agent.signer.deviceId,
        actor: "mind",
        roles: ["agent"],
        label: "GhostMind",
      },
    });
    expect([...anchor.memberRoles(agent.signer.deviceId, "mind")]).toEqual(["agent"]);
  });

  it("cannot emit operational, identity or approval-bearing built-in events", async () => {
    const agent = { ...member(2, ["agent"]), actor: "mind" };
    const { anchor } = await bootstrap([agent]);
    const k = await openKernel(agent);
    await exchange(anchor, k);
    const attempts = [
      {
        type: "incident.declared",
        aggregate: { type: "incident", id: "i1" },
        payload: { title: "x", severity: 2, assetId: null },
      },
      {
        type: "asset.status.set",
        aggregate: { type: "asset", id: "a1" },
        payload: { status: "degraded", reason: "x" },
      },
      {
        type: "workspace.device.admitted",
        aggregate: { type: "workspace", id: WS },
        payload: {
          device: member(3, []).signer.deviceId,
          actor: "evil",
          roles: ["owner"],
          label: "x",
        },
      },
      {
        type: "workspace.device.removed",
        aggregate: { type: "workspace", id: WS },
        payload: { device: ANCHOR.signer.deviceId, reason: "x" },
      },
    ];
    for (const a of attempts) await expect(k.append(a)).rejects.toThrow(/may not emit/);
  });
});
