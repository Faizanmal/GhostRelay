/**
 * Scheduled triggers (R3.1): fire only while a runtime is active, only on the publishing device, once per slot,
 * never for slots before publication, and never backfill slots missed while the runtime was stopped.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { publish } from "./commands";
import { localConnectors } from "./connectors";
import { SHIFT_CHECK } from "./templates";
import {
  Clock,
  FakeLocal,
  FOUNDER,
  T0,
  founder,
  runtime,
  settle,
  signer,
  ctxOf,
} from "./test-support";

const SLOT_MS = 480 * 60_000; // SHIFT_CHECK: every 8 hours

const slotsOf = (k: Awaited<ReturnType<typeof founder>>) =>
  k
    .rows("wf_instances")
    .map((r) => (r["scope"] as { trigger?: { slot?: number } } | null)?.trigger?.slot)
    .filter((s): s is number => typeof s === "number")
    .sort((a, b) => a - b);

describe("schedule trigger", () => {
  it("fires once per slot while running, on the publisher only, without backfill", async () => {
    const clock = new Clock();
    const other = signer(7);
    const k = await founder(clock, [{ signer: other, actor: "ola", roles: ["operator"] }]);
    // T0 is exactly a slot boundary; publish one second into the slot so it began before publication.
    clock.advance(1_000);
    await publish(ctxOf(k, FOUNDER.signer.deviceId, clock), {
      defId: "wf-walk",
      graph: SHIFT_CHECK.graph,
    });
    const local = new FakeLocal();
    const rt = runtime(k, FOUNDER.signer.deviceId, clock, localConnectors(local));
    // Another device's runtime on the same ledger never fires the publisher's schedule.
    const rtOther = runtime(k, other.deviceId, clock, localConnectors(new FakeLocal()));
    rt.start();
    rtOther.start();

    // The slot containing the publication began before it: no run.
    await settle(rt, k);
    await settle(rtOther, k);
    expect(slotsOf(k)).toEqual([]);

    // Next slot: exactly one run, even when pumped repeatedly inside the slot.
    const firstSlot = Math.floor(T0 / SLOT_MS) + 1;
    clock.t = firstSlot * SLOT_MS + 5_000;
    for (let i = 0; i < 5; i++) {
      await settle(rt, k);
      await settle(rtOther, k);
      clock.advance(60_000);
    }
    expect(slotsOf(k)).toEqual([firstSlot]);
    expect(local.tasks.size).toBe(1);
    expect(k.rows("wf_instances")[0]?.["owner"]).toBe(FOUNDER.signer.deviceId);

    // Stopped for three slots: nothing fires, and restarting fires only the current slot.
    rt.stop();
    clock.t = (firstSlot + 4) * SLOT_MS + 1_000;
    rt.start();
    await settle(rt, k);
    expect(slotsOf(k)).toEqual([firstSlot, firstSlot + 4]);
    expect(local.tasks.size).toBe(2);
    rt.stop();
    rtOther.stop();
  });

  it("for any sequence of active and stopped periods, each slot fires at most once and only while active", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ active: fc.boolean(), steps: fc.integer({ min: 1, max: 6 }) }), {
          minLength: 1,
          maxLength: 8,
        }),
        async (periods) => {
          const clock = new Clock();
          const k = await founder(clock);
          const publishedAt = clock.t;
          await publish(ctxOf(k, FOUNDER.signer.deviceId, clock), {
            defId: "wf-walk",
            graph: SHIFT_CHECK.graph,
          });
          const rt = runtime(k, FOUNDER.signer.deviceId, clock, localConnectors(new FakeLocal()));
          const activeSlots = new Set<number>();
          for (const p of periods) {
            if (p.active) rt.start();
            else rt.stop();
            for (let i = 0; i < p.steps; i++) {
              clock.advance(SLOT_MS / 2);
              if (p.active) {
                await settle(rt, k);
                const slot = Math.floor(clock.t / SLOT_MS);
                if (slot * SLOT_MS >= publishedAt) activeSlots.add(slot);
              }
            }
          }
          rt.stop();
          const fired = slotsOf(k);
          expect(new Set(fired).size).toBe(fired.length); // at most once per slot
          for (const s of fired) expect(activeSlots.has(s)).toBe(true); // only slots seen while active
        },
      ),
      { numRuns: 30 },
    );
  }, 120_000);
});
