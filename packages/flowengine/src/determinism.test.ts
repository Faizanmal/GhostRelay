/**
 * P-WF-1: instance state is a function of the definition and the ordered events. Two replicas that receive
 * the same events in different orders, and a full rebuild, agree on every wf_* row. P-WF-3: random approval
 * permutations never let an off-node action run without a matching approval.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MemoryPersistence } from "@ghostrelay/kernel/core";
import { decideApproval, publish, startManual } from "./commands";
import { simulatedConnectors } from "./connectors";
import { FLOW_TABLES, stepsOf } from "./projector";
import { MANUAL_CHECKLIST } from "./templates";
import {
  Clock,
  FOUNDER,
  ctxOf,
  founder,
  openKernel,
  runtime,
  settle,
  signer,
} from "./test-support";
import type { WorkflowGraphInput } from "./schema";

const tables = (k: { rows(t: string): { id: string }[] }) =>
  JSON.stringify(FLOW_TABLES.map((t) => k.rows(t).sort((a, b) => (a.id < b.id ? -1 : 1))));

const guarded: WorkflowGraphInput = {
  schemaVersion: 1,
  name: "guarded",
  nodes: [
    { id: "start", type: "trigger.manual", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      id: "ok",
      type: "approval",
      label: "OK",
      position: { x: 0, y: 1 },
      config: { prompt: "send {{trigger.input.v}}?" },
    },
    {
      id: "send",
      type: "http",
      label: "Send",
      position: { x: 0, y: 2 },
      config: { method: "POST", url: "https://h.example.org/x", body: { var: "trigger.input" } },
    },
    { id: "end", type: "end", label: "End", position: { x: 0, y: 3 }, config: {} },
  ],
  edges: [
    { id: "1", source: "start", sourcePort: "next", target: "ok" },
    { id: "2", source: "ok", sourcePort: "approved", target: "send" },
    { id: "3", source: "send", sourcePort: "next", target: "end" },
  ],
  allowedOrigins: ["https://h.example.org"],
};

describe("determinism", () => {
  it("replicas and rebuilds agree for any delivery order (P-WF-1)", async () => {
    const clock = new Clock();
    const k = await founder(clock);
    const ctx = ctxOf(k, FOUNDER.signer.deviceId, clock);
    await publish(ctx, { defId: "wf-m", graph: MANUAL_CHECKLIST.graph });
    await publish(ctx, { defId: "wf-g", graph: guarded });
    const rt = runtime(k, FOUNDER.signer.deviceId, clock, simulatedConnectors());
    rt.start();
    for (const sev of [1, 5])
      await startManual(ctx, "wf-m", { equipment: `E${String(sev)}`, severity: sev });
    const g = await startManual(ctx, "wf-g", { v: 1 });
    await settle(rt, k);
    clock.advance(20 * 60_000);
    await settle(rt, k);
    await decideApproval(
      ctx,
      g,
      stepsOf(k.get("wf_instances", g) ?? ({} as never)).at(-1)?.key ?? "",
      "approve",
    );
    await settle(rt, k);
    rt.stop();
    const events = k.linearized();
    expect(k.rows("wf_instances").every((r) => r["status"] === "completed")).toBe(true);
    const reference = tables(k);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.nat(), { minLength: events.length, maxLength: events.length }),
        async (keys) => {
          const order = events
            .map((e, i) => ({ e, k: keys[i] ?? 0 }))
            .sort((a, b) => a.k - b.k)
            .map((x) => x.e);
          const replica = await openKernel(signer(7), "observer", clock, new MemoryPersistence());
          for (let i = 0; i < order.length; i += 5) await replica.ingest(order.slice(i, i + 5));
          expect(replica.status().pending).toBe(0);
          expect(tables(replica)).toBe(reference);
          await replica.rebuild();
          expect(tables(replica)).toBe(reference);
        },
      ),
      { numRuns: 30 },
    );
  });

  it("an off-node action never runs without an approval of its exact inputs (P-WF-3)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom("approve", "reject", "expire", "wait"), {
          minLength: 1,
          maxLength: 4,
        }),
        async (script) => {
          const clock = new Clock();
          const k = await founder(clock);
          const ctx = ctxOf(k, FOUNDER.signer.deviceId, clock);
          await publish(ctx, { defId: "wf-g", graph: guarded });
          const calls: Parameters<typeof simulatedConnectors>[0] = [];
          const rt = runtime(k, FOUNDER.signer.deviceId, clock, simulatedConnectors(calls));
          rt.start();
          const id = await startManual(ctx, "wf-g", { v: 2 });
          let approved = false;
          for (const act of script) {
            await settle(rt, k);
            const s = stepsOf(k.get("wf_instances", id) ?? ({} as never)).find(
              (x) => x.nodeId === "ok",
            );
            if (s?.state !== "approval") break;
            if (act === "approve" || act === "reject") {
              await decideApproval(ctx, id, s.key, act);
              approved = act === "approve";
            } else if (act === "expire") clock.advance(5 * 60 * 60_000);
          }
          await settle(rt, k);
          rt.stop();
          const ok = stepsOf(k.get("wf_instances", id) ?? ({} as never)).find(
            (x) => x.nodeId === "ok",
          );
          const ran = calls.filter((c) => c.type === "http").length;
          expect(ran).toBe(approved && ok?.port === "approved" ? 1 : 0);
          if (ran) expect(ok?.approval?.decision).toBe("approve");
        },
      ),
      { numRuns: 40 },
    );
  });
});
