/**
 * Property-based tests for the kernel (docs/architecture/13-correctness-properties.md).
 *
 * Each run simulates three replicas (two operators, one field device) working through random partition
 * phases: within a phase only replicas in the same group exchange events, everyone keeps writing
 * (concurrent updates). After the phases the network heals. Then:
 *   P-CONV-1/3  all replicas and a fresh observer fed a shuffled, duplicated, chunked delivery converge
 *   P-IDEM-1    redelivery changes nothing
 *   P-REPL-1/3  rebuild and snapshot-seeded reopen give the same state hash
 *   P-TAMP-1    a tampered copy of any event is quarantined and changes nothing
 *   no-LWW      safety invariants hold for every asset, incident and inspection
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { asText } from "./codec";
import type { SignedEvent } from "./envelope";
import type { AppendCommand, Kernel } from "./kernel";
import { MemoryPersistence } from "./persistence/memory";
import { ANCHOR, bootstrap, exchange, member, openKernel, type Member } from "./test-support";

const MEMBERS: Member[] = [
  member(11, ["operator"]),
  member(12, ["operator"]),
  member(13, ["field"]),
];
const ASSET_STATUS = ["operational", "degraded", "out_of_service"];
const TASK_STATES = ["open", "assigned", "in_progress", "blocked", "done", "verified", "cancelled"];
const INCIDENT_STATES = ["declared", "acknowledged", "mitigating", "resolved", "closed"];

function command(action: number, target: number, choice: number, n: number): AppendCommand {
  const asset = { type: "asset", id: `asset-${String(target)}` };
  const task = { type: "task", id: `task-${String(target)}` };
  const insp = { type: "inspection", id: `insp-${String(target)}` };
  const inc = { type: "incident", id: `inc-${String(target)}` };
  const pick = <T>(list: readonly T[]) => list[choice % list.length] as T;
  switch (action) {
    case 0:
      return {
        type: "asset.registered",
        aggregate: asset,
        payload: { name: `Asset ${String(target)}`, kind: "pump", siteId: "site-1" },
      };
    case 1:
      return {
        type: "asset.status.set",
        aggregate: asset,
        payload: { status: pick(ASSET_STATUS), reason: `r${String(n)}` },
      };
    case 2:
      return {
        type: "asset.renamed",
        aggregate: asset,
        payload: { name: `Asset ${String(target)}.${String(choice)}` },
      };
    case 3:
      return {
        type: "task.created",
        aggregate: task,
        payload: {
          title: `Task ${String(target)}`,
          siteId: "site-1",
          assetId: null,
          priority: "normal",
        },
      };
    case 4:
      return {
        type: "task.assigned",
        aggregate: task,
        payload: { assignee: pick(["maria", "omar", "li"]) },
      };
    case 5:
      return {
        type: "task.status.changed",
        aggregate: task,
        payload: { from: pick(TASK_STATES), to: pick([...TASK_STATES].reverse()), note: "" },
      };
    case 6:
      return {
        type: "task.checklist.completed",
        aggregate: task,
        payload: { itemId: `item-${String(choice % 3)}`, label: "Check" },
      };
    case 7:
      return {
        type: "inspection.scheduled",
        aggregate: insp,
        payload: { assetId: `asset-${String(target)}`, title: "Check" },
      };
    case 8:
      return {
        type: "inspection.result.decided",
        aggregate: insp,
        payload: { result: pick(["pass", "conditional", "fail"]), basis: "" },
      };
    case 9:
      return {
        type: "inspection.finding.recorded",
        aggregate: insp,
        payload: { findingId: `f-${String(n)}`, severity: 1 + (choice % 5), text: "finding" },
      };
    case 10:
      return { type: "inspection.closed", aggregate: insp, payload: {} };
    case 11:
      return {
        type: "incident.declared",
        aggregate: inc,
        payload: { title: "Outage", severity: 1 + (choice % 5), assetId: null },
      };
    case 12:
      return {
        type: "incident.severity.changed",
        aggregate: inc,
        payload: { severity: 1 + (choice % 5) },
      };
    case 13:
      return {
        type: "incident.state.changed",
        aggregate: inc,
        payload: { from: pick(INCIDENT_STATES), to: pick([...INCIDENT_STATES].reverse()) },
      };
    default:
      return {
        type: "incident.note.added",
        aggregate: inc,
        payload: { noteId: `n-${String(n)}`, text: "update" },
      };
  }
}

const opArb = fc.record({
  replica: fc.nat({ max: 2 }),
  action: fc.nat({ max: 14 }),
  target: fc.nat({ max: 1 }),
  choice: fc.nat({ max: 20 }),
});
const phaseArb = fc.record({
  groups: fc.tuple(fc.nat({ max: 1 }), fc.nat({ max: 1 }), fc.nat({ max: 1 })),
  ops: fc.array(opArb, { minLength: 1, maxLength: 8 }),
});
const scenarioArb = fc.record({
  phases: fc.array(phaseArb, { minLength: 1, maxLength: 4 }),
  seed: fc.integer(),
});

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

let genesis: SignedEvent[] | null = null;
async function genesisEvents(): Promise<SignedEvent[]> {
  genesis ??= (await bootstrap(MEMBERS)).events;
  return genesis;
}

async function simulate(
  phases: {
    groups: [number, number, number];
    ops: { replica: number; action: number; target: number; choice: number }[];
  }[],
) {
  const g = await genesisEvents();
  const replicas: Kernel[] = [];
  for (const m of MEMBERS) {
    const k = await openKernel(m);
    await k.ingest(g);
    replicas.push(k);
  }
  let n = 0;
  for (const phase of phases) {
    for (const op of phase.ops) {
      const k = replicas[op.replica]!;
      try {
        await k.append(command(op.action, op.target, op.choice, n++));
      } catch (error) {
        // Authorization or validation refusals are expected (e.g. field staff restoring an asset).
        if (
          !(error instanceof Error) ||
          !["AuthzError", "ValidationError"].includes((error as { code?: string }).code ?? "")
        )
          throw error;
      }
      // Partition: sync only inside the same group.
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++)
          if (phase.groups[i] === phase.groups[j]) await exchange(replicas[i]!, replicas[j]!);
      }
    }
  }
  // Heal: two full rounds of anti-entropy.
  for (let round = 0; round < 2; round++) {
    await exchange(replicas[0]!, replicas[1]!);
    await exchange(replicas[1]!, replicas[2]!);
    await exchange(replicas[0]!, replicas[2]!);
  }
  return replicas;
}

function ids(k: Kernel): string[] {
  return k.linearized().map((e) => e.id);
}

describe("kernel properties", () => {
  it("replicas converge after partitions; any delivery order with duplicates gives the same state; replay is deterministic", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ phases, seed }) => {
        const replicas = await simulate(phases);
        const [a, b, c] = replicas as [Kernel, Kernel, Kernel];
        // P-CONV-1 / P-CONV-3 among the authorized replicas.
        expect(ids(b)).toEqual(ids(a));
        expect(ids(c)).toEqual(ids(a));
        expect(b.stateHash()).toBe(a.stateHash());
        expect(c.stateHash()).toBe(a.stateHash());
        for (const k of replicas) expect(k.status().pending).toBe(0);

        // Fresh observer: shuffled, duplicated, chunked delivery (out of order, redelivery).
        const random = rng(seed);
        const all = a.linearized();
        const delivery = shuffle([...all, ...all.filter(() => random() < 0.3)], random);
        const persistence = new MemoryPersistence();
        const observer = await openKernel(null, persistence, { snapshotEvery: 3 });
        for (let i = 0; i < delivery.length;) {
          const size = 1 + Math.floor(random() * 5);
          await observer.ingest(delivery.slice(i, i + size));
          i += size;
        }
        expect(ids(observer)).toEqual(ids(a));
        expect(observer.stateHash()).toBe(a.stateHash());
        expect(observer.status().pending).toBe(0);

        // P-IDEM-1: redelivering everything changes nothing.
        const before = observer.stateHash();
        const again = await observer.ingest(all);
        expect(again.every((o) => o.result === "duplicate")).toBe(true);
        expect(observer.stateHash()).toBe(before);

        // P-REPL-1: full rebuild from the empty state.
        expect(await observer.rebuild()).toBe(before);
        // P-REPL-3: reopen from storage, seeded by the persisted snapshot, then refold the tail.
        const reopened = await openKernel(null, persistence, { snapshotEvery: 3 });
        expect(reopened.stateHash()).toBe(before);
        expect(reopened.status().recovery.readModelsRewritten).toBe(false);

        // P-TAMP-1: a tampered copy of a random event (delivered first) is quarantined; the genuine one still lands.
        if (all.length > 0) {
          const victim = all[Math.floor(random() * all.length)]!;
          const tampered = JSON.parse(JSON.stringify(victim)) as SignedEvent;
          const field = Math.floor(random() * 3);
          if (field === 0)
            tampered.sig = (tampered.sig.startsWith("A") ? "B" : "A") + tampered.sig.slice(1);
          else if (field === 1)
            tampered.header = { ...tampered.header, wall: tampered.header.wall + 1 };
          else tampered.payload = { ...tampered.payload, injected: "x" };
          const fresh = await openKernel(null);
          expect((await fresh.ingest([tampered]))[0]?.result).toBe("quarantined");
          await fresh.ingest(all);
          expect(fresh.stateHash()).toBe(a.stateHash());
        }

        // No last-write-wins for safety-sensitive decisions.
        for (const asset of a.rows("rm_assets")) {
          const values = (asset["statuses"] as { v: string }[]).map((s) => s.v);
          if (values.includes("out_of_service")) expect(asset["status"]).toBe("out_of_service");
          expect(asset["statusConflict"]).toBe(new Set(values).size > 1);
        }
        for (const incident of a.rows("rm_incidents")) {
          const values = (incident["severities"] as { v: number }[]).map((s) => s.v);
          expect(incident["severity"]).toBe(Math.max(...values));
        }
        for (const insp of a.rows("rm_inspections")) {
          const values = new Set((insp["results"] as { v: string }[]).map((s) => s.v));
          if (values.size > 1) expect(["disputed", "closed"]).toContain(insp["state"]);
          if (insp["state"] === "closed") expect(insp["result"]).not.toBeNull();
        }
      }),
      { numRuns: 25 },
    );
  }, 600_000);

  it("a device removed during a partition: its concurrent events are SUSPECT everywhere and never projected (P-AUTHZ-2/3)", async () => {
    let suspectsSeen = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 2 }),
        fc.array(opArb, { minLength: 2, maxLength: 10 }),
        fc.nat({ max: 9 }),
        async (victimIndex, ops, removeAt) => {
          const g = await genesisEvents();
          const replicas: Kernel[] = [];
          for (const m of MEMBERS) {
            const k = await openKernel(m);
            await k.ingest(g);
            replicas.push(k);
          }
          const anchor = await openKernel(ANCHOR);
          await anchor.ingest(g);
          const victim = MEMBERS[victimIndex]!;
          let removal: SignedEvent | null = null;
          for (let i = 0; i < ops.length; i++) {
            const op = ops[i]!;
            if (i === Math.min(removeAt, ops.length - 1) && !removal) {
              removal = await anchor.append({
                type: "workspace.device.removed",
                aggregate: { type: "workspace", id: "ws-test" },
                payload: { device: victim.signer.deviceId, reason: "lost" },
              });
            }
            try {
              await replicas[op.replica]?.append(command(op.action, op.target, op.choice, i));
            } catch (error) {
              if (
                !["AuthzError", "ValidationError"].includes((error as { code?: string }).code ?? "")
              )
                throw error;
            }
            // Members sync with each other; the anchor is partitioned until the end.
            await exchange(replicas[0]!, replicas[1]!);
            await exchange(replicas[1]!, replicas[2]!);
          }
          for (const k of replicas) await exchange(anchor, k);
          for (const k of replicas) await exchange(anchor, k);
          const all = [anchor, ...replicas];
          for (const k of all) expect(k.stateHash()).toBe(anchor.stateHash());
          // Every event of the victim not in the removal's causal past is SUSPECT and absent from read models.
          const removalId = removal?.id;
          expect(removalId && anchor.eventStatus(removalId)).toBe("VALID");
          const victimEvents = anchor
            .linearized()
            .filter((e) => e.header.dev === victim.signer.deviceId);
          const projectedIds = new Set(
            ["rm_assets", "rm_tasks", "rm_inspections", "rm_incidents"].flatMap((t) =>
              anchor.rows(t).map((r) => asText(r["lastEvent"])),
            ),
          );
          for (const e of victimEvents) {
            const status = anchor.eventStatus(e.id);
            if (status === "SUSPECT") {
              suspectsSeen++;
              expect(projectedIds.has(e.id)).toBe(false);
            }
            for (const k of replicas) expect(k.eventStatus(e.id)).toBe(status);
          }
        },
      ),
      { numRuns: 15 },
    );
    expect(suspectsSeen).toBeGreaterThan(0); // the scenario really exercised concurrent revocation
  }, 600_000);
});
