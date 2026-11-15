/**
 * Real WebSocket sync through the Node edge node (ws server, global WebSocket clients), edge restart with the
 * durable log, torn-write recovery, and LAN UDP discovery between two edge nodes.
 */
import { mkdtempSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Kernel } from "@ghostrelay/kernel/core";
import { startEdgeNode } from "./node/edge-node";
import { FilePersistence } from "./node/file-persistence";
import { Reconnector, TRANSPORTS } from "./transport";
import { dialWebSocket } from "./transports/websocket";
import {
  WS,
  anchors,
  converged,
  founder,
  replica,
  signer,
  task,
  waitFor,
  type Replica,
  TEST_LIMITS,
} from "./test-support";

const members = [
  { signer: signer(2), actor: "bea", roles: ["operator" as const] },
  { signer: signer(3), actor: "cai", roles: ["field" as const] },
];

function connectTo(r: Replica, url: () => string): Reconnector {
  const rc = new Reconnector(
    () => dialWebSocket(url()),
    (link) => r.node.attach(link, "I", TRANSPORTS["websocket-edge"]),
    { baseMs: 50, maxMs: 500 },
  );
  rc.start();
  return rc;
}

describe("edge node over real WebSockets", () => {
  it("three replicas sync through the edge node, survive an edge restart and converge", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "gr-edge-"));
    let edge = await startEdgeNode({
      dataDir,
      workspaceId: WS,
      anchors: anchors(),
      port: 0,
      label: "t1",
      limits: TEST_LIMITS,
    });
    const f = await founder([...members]);
    await f.kernel.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: edge.deviceId, actor: edge.actor, roles: ["viewer"], label: "edge" },
    });
    const b = await replica("b", members[0]?.signer ?? signer(2), "bea");
    const c = await replica("c", members[1]?.signer ?? signer(3), "cai");
    for (const r of [b, c]) await r.kernel.ingest(f.kernel.linearized());
    let url = edge.url;
    const port = Number(new URL(url).port);
    const conns = [f, b, c].map((r) => connectTo(r, () => url));
    try {
      await f.kernel.append(task("ws-1"));
      await b.kernel
        .append({
          type: "task.assigned",
          aggregate: { type: "task", id: "ws-1" },
          payload: { assignee: "maria" },
        })
        .catch(() => undefined);
      await c.kernel.append({
        type: "incident.declared",
        aggregate: { type: "incident", id: "inc-ws" },
        payload: { title: "Power cut", severity: 3, assetId: null },
      });
      await waitFor(
        () => converged([f, b, c]) && edge.kernel.status().events === f.kernel.status().events,
        30_000,
        "sync via edge",
      );

      // Restart the edge node on the same port and data: clients reconnect with backoff, history is durable.
      const before = edge.kernel.status().events;
      await edge.close();
      await c.kernel.append({
        type: "incident.note.added",
        aggregate: { type: "incident", id: "inc-ws" },
        payload: { noteId: "n1", text: "while edge was down" },
      });
      edge = await startEdgeNode({
        dataDir,
        workspaceId: WS,
        anchors: anchors(),
        port,
        label: "t1",
        limits: TEST_LIMITS,
      });
      url = edge.url;
      expect(edge.kernel.status().events).toBe(before);
      await waitFor(
        () => converged([f, b, c]) && edge.kernel.status().events === f.kernel.status().events,
        30_000,
        "reconverge after restart",
      );
      const status = (await (
        await fetch(url.replace("ws://", "http://").replace("/relaynet", "/status"))
      ).json()) as { sessions: { state: string }[] };
      expect(status.sessions.filter((s) => s.state !== "closed").length).toBeGreaterThanOrEqual(3);
    } finally {
      for (const r of conns) r.stop();
      for (const r of [f, b, c]) r.node.close();
      await edge.close();
    }
  }, 120_000);

  it("the durable log survives a torn final write and refuses interior damage", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gr-log-"));
    const path = join(dir, "ledger.jsonl");
    const f = await founder([]);
    const k = await Kernel.open({
      workspaceId: WS,
      persistence: new FilePersistence(path),
      anchors: anchors(),
    });
    for (const e of f.kernel.linearized()) await k.ingest([e]); // one commit line per event
    await k.close();
    appendFileSync(path, '{"c":"deadbeef","b":"{\\"events\\":[');
    const p = new FilePersistence(path);
    const again = await Kernel.open({ workspaceId: WS, persistence: p, anchors: anchors() });
    expect(p.truncatedTail).toBe(true);
    expect(again.stateHash()).toBe(f.kernel.stateHash());
    await again.close();
    const lines = readFileSync(path, "utf8").split("\n");
    const damaged = [lines[0], "garbage", ...lines.slice(1)].join("\n");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path, damaged);
    await expect(
      Kernel.open({ workspaceId: WS, persistence: new FilePersistence(path), anchors: anchors() }),
    ).rejects.toThrow("damaged");
  });

  it("edge nodes discover each other on the LAN by UDP beacon and sync", async () => {
    const f = await founder([]);
    const d1 = mkdtempSync(join(tmpdir(), "gr-d1-"));
    const d2 = mkdtempSync(join(tmpdir(), "gr-d2-"));
    const e1 = await startEdgeNode({
      dataDir: d1,
      workspaceId: WS,
      anchors: anchors(),
      port: 0,
      label: "d1",
      discovery: true,
      limits: TEST_LIMITS,
    });
    const e2 = await startEdgeNode({
      dataDir: d2,
      workspaceId: WS,
      anchors: anchors(),
      port: 0,
      label: "d2",
      discovery: true,
      limits: TEST_LIMITS,
    });
    try {
      for (const e of [e1, e2])
        await f.kernel.append({
          type: "workspace.device.admitted",
          aggregate: { type: "workspace", id: WS },
          payload: { device: e.deviceId, actor: e.actor, roles: ["viewer"], label: e.actor },
        });
      // Seed only e1; e2 must obtain everything from e1 through the discovered session.
      await e1.kernel.ingest(f.kernel.linearized());
      await e2.kernel.ingest(f.kernel.linearized().slice(0, 1));
      expect(e1.discovery?.error ?? null).toBeNull();
      await waitFor(
        () => e2.kernel.status().events === f.kernel.status().events,
        30_000,
        "discovery sync",
      );
      expect((e1.discovery?.peers.size ?? 0) + (e2.discovery?.peers.size ?? 0)).toBeGreaterThan(0);
    } finally {
      await e1.close();
      await e2.close();
    }
  }, 60_000);
});
