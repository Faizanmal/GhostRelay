/**
 * Independent acceptance test (2026-12-03): three device replicas (founder/admin, operator, field),
 * written against the public Kernel and SyncNode APIs, not copied from the earlier suites.
 * Scenario: online baseline, total partition, concurrent offline edits (including a same-record
 * conflict), hostile ingestion (tampered, forged, replayed, out-of-order), then healed under
 * loss/duplication/reordering/corruption. Asserts convergence, integrity and authorization.
 */
import { describe, expect, it } from "vitest";
import { LoopbackNetwork, NO_FAULTS } from "./transports/loopback";
import { Reconnector, TRANSPORTS } from "./transport";
import { converged, founder, replica, signer, task, waitFor, type Replica } from "./test-support";

const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const C = { signer: signer(3), actor: "cai", roles: ["field" as const] };
const STRANGER = signer(9); // never admitted

async function world() {
  const f = await founder([B, C]);
  const genesis = f.kernel.linearized();
  const b = await replica("b", B.signer, B.actor);
  const c = await replica("c", C.signer, C.actor);
  for (const x of [b, c]) await x.kernel.ingest(genesis);
  return { f, b, c, all: [f, b, c] as Replica[] };
}

function keep(net: LoopbackNetwork, a: Replica, b: Replica): Reconnector {
  const rc = new Reconnector(
    () => {
      const [la, lb] = net.link(a.name, b.name);
      b.node.attach(lb, "R", TRANSPORTS.loopback);
      return Promise.resolve(la);
    },
    (link) => {
      a.node.attach(link, "I", TRANSPORTS.loopback);
    },
    { baseMs: 20, maxMs: 200 },
  );
  rc.start();
  return rc;
}

const ids = (r: Replica): string[] => r.kernel.linearized().map((e) => e.id);

describe("three-replica acceptance", () => {
  it("offline concurrent edits, hostile input, lossy reconnection: converges with integrity", async () => {
    const { f, b, c, all } = await world();
    const net = new LoopbackNetwork(4242);
    const rcs = [keep(net, f, b), keep(net, b, c), keep(net, c, f)];
    try {
      // 1. Online baseline.
      await f.kernel.append(task("base"));
      await waitFor(() => converged(all), 15_000, "baseline");
      expect(c.kernel.get("rm_tasks", "base")).toBeDefined();

      // 2. Total partition.
      for (const [x, y] of [
        ["f", "b"],
        ["b", "c"],
        ["c", "f"],
      ] as const)
        net.partition(x, y);
      await new Promise((r) => setTimeout(r, 100));

      // 3. Concurrent offline changes on all three replicas.
      const authored: string[] = [];
      authored.push((await f.kernel.append(task("f-only"))).id);
      authored.push((await b.kernel.append(task("b-only"))).id);
      for (const [who, sev] of [
        [f, 2],
        [b, 5],
      ] as const)
        authored.push(
          (
            await who.kernel.append({
              type: "incident.declared",
              aggregate: { type: "incident", id: "same-inc" },
              payload: { title: `by ${who.name}`, severity: sev, assetId: null },
            })
          ).id,
        );
      // Field role must not be able to create tasks (authorization offline).
      await expect(c.kernel.append(task("c-forbidden"))).rejects.toMatchObject({
        code: "AuthzError",
      });
      authored.push(
        (
          await c.kernel.append({
            type: "incident.declared",
            aggregate: { type: "incident", id: "c-inc" },
            payload: { title: "field report", severity: 3, assetId: null },
          })
        ).id,
      );
      expect(new Set(all.map((r) => r.kernel.stateHash())).size).toBe(3); // diverged while offline

      // 4. Hostile ingestion at C while partitioned.
      const fe = f.kernel.linearized().find((e) => e.id === authored[0]);
      expect(fe).toBeDefined();
      const tampered = structuredClone(fe!);
      (tampered.payload as Record<string, unknown>)["title"] = "TAMPERED";
      const bad = await c.kernel.ingest([tampered]);
      expect(bad[0]?.result).not.toBe("accepted");
      expect(c.kernel.get("rm_tasks", "f-only")).toBeUndefined();

      const forgedSig = structuredClone(fe!);
      forgedSig.sig = fe!.sig.slice(0, -2) + (fe!.sig.endsWith("AA") ? "BB" : "AA");
      expect((await c.kernel.ingest([forgedSig]))[0]?.result).not.toBe("accepted");

      // A device that was never admitted signs a syntactically valid event.
      const rogue = await replica("rogue", STRANGER, "mallory");
      await rogue.kernel.ingest(f.kernel.linearized().slice(0, 3)).catch(() => undefined);
      const rogueEvt = await rogue.kernel.append(task("rogue-task")).catch(() => null);
      if (rogueEvt) {
        const out = await c.kernel.ingest([rogueEvt]);
        const status = out[0]?.status as unknown as string | undefined;
        expect(out[0]?.result === "accepted" && status === "valid").toBe(false);
        expect(c.kernel.get("rm_tasks", "rogue-task")).toBeUndefined();
      }

      // Out-of-order and duplicated delivery of B's real events to C (reverse order, twice).
      const bEvents = b.kernel.linearized().filter((e) => e.header.dev === B.signer.deviceId);
      const reversed = [...bEvents].reverse();
      await c.kernel.ingest(reversed);
      const dup = await c.kernel.ingest(reversed);
      expect(dup.every((o) => o.result === "duplicate")).toBe(true);
      expect(c.kernel.status().pending).toBe(0);
      expect(c.kernel.get("rm_tasks", "b-only")).toBeDefined();

      // 5. Heal under hostile network conditions (loss, duplication, reordering, corruption).
      net.healAll();
      net.faults = { drop: 0.2, duplicate: 0.25, jitterMs: 30, corrupt: 0.1 };
      await new Promise((r) => setTimeout(r, 800));
      net.faults = { ...NO_FAULTS, duplicate: 0.1, jitterMs: 15 };
      await waitFor(() => converged(all), 60_000, "post-heal convergence");

      // 6. Verdicts.
      const hash = f.kernel.stateHash();
      expect(b.kernel.stateHash()).toBe(hash);
      expect(c.kernel.stateHash()).toBe(hash);
      for (const r of all) {
        const have = new Set(ids(r));
        for (const id of authored) expect(have.has(id), `${r.name} lacks ${id}`).toBe(true);
        expect(
          have.has(tampered.id) && r.kernel.get("rm_tasks", "f-only")?.["title"] === "TAMPERED",
        ).toBe(false);
        expect(r.kernel.get("rm_tasks", "c-forbidden")).toBeUndefined();
        expect(r.kernel.get("rm_tasks", "rogue-task")).toBeUndefined();
      }
      expect(ids(f)).toEqual(ids(b));
      expect(ids(b)).toEqual(ids(c));
      // Concurrent same-record edit is resolved identically everywhere.
      const resolved = all.map((r) =>
        JSON.stringify(
          r.kernel.get("incidents", "same-inc") ?? r.kernel.get("rm_incidents", "same-inc"),
        ),
      );
      expect(resolved[0]).toBeDefined();
      expect(new Set(resolved).size).toBe(1);
      expect(net.stats.dropped).toBeGreaterThan(0);
      expect(net.stats.duplicated).toBeGreaterThan(0);
    } finally {
      for (const r of rcs) r.stop();
      for (const r of all) r.node.close();
    }
  }, 180_000);
});
