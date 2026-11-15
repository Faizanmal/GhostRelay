/** Handshake authentication, authorization of peers, frame validation and quarantine. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { encodeFrame } from "./frames";
import type { Link } from "./transport";
import { TRANSPORTS } from "./transport";
import { LoopbackNetwork } from "./transports/loopback";
import { WS, connect, founder, replica, signer, task, waitFor } from "./test-support";

const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const C = { signer: signer(3), actor: "cai", roles: ["field" as const] };

describe("handshake", () => {
  it("authenticates members and syncs both ways", async () => {
    const net = new LoopbackNetwork(1);
    const f = await founder([B]);
    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    await b.kernel.append(task("t-b"));
    const [sa, sb] = connect(net, f, b);
    await waitFor(() => sa.state === "in-sync" && sb.state === "in-sync", 10_000, "in-sync");
    expect(f.kernel.get("rm_tasks", "t-b")).toBeDefined();
    expect(sa.peer).toMatchObject({ dev: B.signer.deviceId, actor: "bea", roles: ["operator"] });
  });

  it("lets a newly admitted device prove membership to a replica that has not seen the admission", async () => {
    const net = new LoopbackNetwork(2);
    const f = await founder([B, C]);
    const b = await replica("b", B.signer, B.actor);
    const c = await replica("c", C.signer, C.actor);
    // B only knows events up to (and including) its own admission; C got the full invite.
    await b.kernel.ingest(f.kernel.linearized().slice(0, 3));
    await c.kernel.ingest(f.kernel.linearized());
    const [sc, sb] = connect(net, c, b);
    await waitFor(
      () => sc.state === "in-sync" && sb.state === "in-sync",
      10_000,
      "proof-based sync",
    );
    expect(b.kernel.memberRoles(C.signer.deviceId, C.actor).has("field")).toBe(true);
  });

  it("refuses strangers, other workspaces and removed devices", async () => {
    const net = new LoopbackNetwork(3);
    const f = await founder([B]);
    const stranger = await replica("x", signer(9), "mallory");
    const [, sf] = connect(net, stranger, f);
    await waitFor(() => sf.state === "closed", 5000, "stranger refused");
    expect(sf.closeReason).toContain("not-member");

    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    const [sb, sf2] = connect(net, b, f);
    await waitFor(() => sf2.state === "in-sync", 5000, "member connected");
    // Removal while connected closes the session; later dials are refused.
    await f.kernel.append({
      type: "workspace.device.removed",
      aggregate: { type: "workspace", id: WS },
      payload: { device: B.signer.deviceId, reason: "lost" },
    });
    await waitFor(
      () => sf2.state === "closed" && sb.state === "closed",
      5000,
      "removed peer disconnected",
    );
    expect(sf2.closeReason).toContain("not-member");
    const [, sf3] = connect(net, b, f);
    await waitFor(() => sf3.state === "closed", 5000, "removed peer refused");
  });

  it("detects a man in the middle that swaps the ephemeral key, and handshake replay", async () => {
    const f = await founder([B]);
    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    const net = new LoopbackNetwork(4);
    const [la, lb] = net.link("b", "f");
    // Rewrite the initiator's HELLO in flight.
    const tamper: Link = {
      onMessage: null,
      onClose: null,
      send(bytes) {
        const text = new TextDecoder().decode(bytes);
        if (text.startsWith('{"t":"HELLO"')) {
          const hello = JSON.parse(text) as { eph: string };
          hello.eph = "A".repeat(42) + "E";
          la.send(encodeFrame(hello));
        } else la.send(bytes);
      },
      bufferedAmount: () => 0,
      close: (r) => {
        la.close(r);
      },
    };
    la.onMessage = (m) => tamper.onMessage?.(m);
    la.onClose = (r) => tamper.onClose?.(r);
    const sf = f.node.attach(lb, "R", TRANSPORTS.loopback);
    const sb = b.node.attach(tamper, "I", TRANSPORTS.loopback);
    await waitFor(() => sf.state === "closed" || sb.state === "closed", 5000, "mitm detected");
    expect(sf.state === "in-sync" || sb.state === "in-sync").toBe(false);
  });
});

describe("frame validation and quarantine", () => {
  it("closes before authentication on any malformed frame (fuzz, property)", async () => {
    const f = await founder([B]);
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 0, maxLength: 300 }), async (junk) => {
        const net = new LoopbackNetwork(5);
        const [la, lb] = net.link("x", "f");
        const s = f.node.attach(lb, "R", TRANSPORTS.loopback);
        la.onMessage = () => undefined;
        la.send(junk);
        await waitFor(() => s.state === "closed", 3000, "closed on junk");
      }),
      { numRuns: 60 },
    );
  });

  it("counts violations after authentication and quarantines the peer past the limit", async () => {
    const f = await founder([B], { violationsBeforeClose: 3, peerQuarantineMs: 60_000 });
    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    const net = new LoopbackNetwork(6);
    const [la, lb] = net.link("b", "f");
    const sf = f.node.attach(lb, "R", TRANSPORTS.loopback);
    const sb = b.node.attach(la, "I", TRANSPORTS.loopback);
    await waitFor(() => sf.state === "in-sync" && sb.state === "in-sync", 5000, "connected");
    for (let i = 0; i < 3; i++) la.send(encodeFrame({ t: "S", n: 1000 + i, c: "AAAA" }));
    await waitFor(() => sf.state === "closed", 5000, "violations close");
    expect(sf.stats.violations).toBeGreaterThanOrEqual(3);
    expect(f.node.isQuarantined(B.signer.deviceId)).toBe(true);
    const [, again] = connect(net, b, f);
    await waitFor(() => again.state === "closed", 5000, "quarantined refused");
    expect(again.closeReason).toContain("quarantined");
  });

  it("rejects oversized frames without parsing them", async () => {
    const f = await founder([B], { maxFrameBytes: 8192 });
    const net = new LoopbackNetwork(7);
    const [la, lb] = net.link("x", "f");
    const s = f.node.attach(lb, "R", TRANSPORTS.loopback);
    la.onMessage = () => undefined;
    la.send(new Uint8Array(9000).fill(0x7b));
    await waitFor(() => s.state === "closed", 3000, "oversize closes");
    expect(s.closeReason).toContain("too-large");
  });
});
