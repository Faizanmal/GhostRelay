/**
 * Multi-replica sync under faults (relaynet R2, R6, R8): partitions, duplicated, reordered, dropped and
 * corrupted packets, links killed mid-transfer, eventual reconnection with backoff. Plus store-and-forward
 * across a relay that holds only a read role, causal dependency recovery by WANT, and backpressure.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { encodeFrame } from "./frames";
import { Reconnector, TRANSPORTS, type Link } from "./transport";
import { LoopbackNetwork, NO_FAULTS } from "./transports/loopback";
import {
  WS,
  connect,
  converged,
  founder,
  replica,
  signer,
  task,
  waitFor,
  type Replica,
} from "./test-support";

const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const C = { signer: signer(3), actor: "cai", roles: ["field" as const] };
const R = { signer: signer(4), actor: "relay", roles: ["viewer" as const] };

async function world() {
  const f = await founder([B, C, R]);
  const genesis = f.kernel.linearized();
  const b = await replica("b", B.signer, B.actor);
  const c = await replica("c", C.signer, C.actor);
  const r = await replica("r", R.signer, R.actor);
  for (const x of [b, c, r]) await x.kernel.ingest(genesis);
  return { f, b, c, r };
}

/** Keep a pair connected: redial with backoff whenever the link drops or the dial fails (partition). */
function keepConnected(net: LoopbackNetwork, a: Replica, b: Replica, seed: number): Reconnector {
  const rc = new Reconnector(
    () => {
      const [la, lb] = net.link(a.name, b.name);
      b.node.attach(lb, "R", TRANSPORTS.loopback);
      return Promise.resolve(la);
    },
    (link) => {
      a.node.attach(link, "I", TRANSPORTS.loopback);
    },
    { baseMs: 20, maxMs: 300, random: () => (seed = (seed * 16807) % 2147483647) / 2147483647 },
  );
  rc.start();
  return rc;
}

const COMMANDS = [
  (i: number) => task(`t${String(i % 4)}`),
  (i: number) => ({
    type: "task.assigned",
    aggregate: { type: "task", id: `t${String(i % 4)}` },
    payload: { assignee: ["maria", "omar"][i % 2] ?? "maria" },
  }),
  (i: number) => ({
    type: "incident.declared",
    aggregate: { type: "incident", id: `inc${String(i % 3)}` },
    payload: { title: "Leak", severity: 1 + (i % 5), assetId: null },
  }),
  (i: number) => ({
    type: "incident.severity.changed",
    aggregate: { type: "incident", id: `inc${String(i % 3)}` },
    payload: { severity: 1 + ((i * 7) % 5) },
  }),
  (i: number) => ({
    type: "incident.note.added",
    aggregate: { type: "incident", id: `inc${String(i % 3)}` },
    payload: { noteId: `n${String(i)}`, text: "update" },
  }),
];

describe("convergence of isolated replicas under faults", () => {
  it("4 replicas (one a read-only relay) converge after partitions, dup/reorder/drop/corrupt and link kills (property)", async () => {
    const pairs = [
      ["f", "b"],
      ["b", "c"],
      ["c", "r"],
      ["r", "f"],
    ] as const;
    const totals = { dropped: 0, duplicated: 0, corrupted: 0, retries: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.array(
          fc.oneof(
            fc.record({
              k: fc.constant("op" as const),
              who: fc.constantFrom("f", "b", "c"),
              cmd: fc.nat({ max: COMMANDS.length - 1 }),
            }),
            fc.record({ k: fc.constant("cut" as const), pair: fc.nat({ max: 3 }) }),
            fc.record({ k: fc.constant("heal" as const), pair: fc.nat({ max: 3 }) }),
            fc.record({
              k: fc.constant("faults" as const),
              drop: fc.double({ min: 0, max: 0.25, noNaN: true }),
              dup: fc.double({ min: 0, max: 0.3, noNaN: true }),
              jitter: fc.nat({ max: 40 }),
              corrupt: fc.double({ min: 0, max: 0.05, noNaN: true }),
            }),
          ),
          { minLength: 4, maxLength: 16 },
        ),
        async (seed, steps) => {
          const w = await world();
          const by: Record<string, Replica> = { f: w.f, b: w.b, c: w.c, r: w.r };
          const net = new LoopbackNetwork(seed);
          const keepers = pairs.map(([x, y], i) => keepConnected(net, by[x]!, by[y]!, seed + i));
          let n = 0;
          try {
            for (const s of steps) {
              if (s.k === "op") {
                await by[s.who]!.kernel.append(COMMANDS[s.cmd]?.(n++) ?? task("t0")).catch(
                  (e: unknown) => {
                    // Role refusals are expected (field staff cannot create tasks); anything else fails the run.
                    if (
                      !["AuthzError", "ValidationError"].includes(
                        (e as { code?: string }).code ?? "",
                      )
                    )
                      throw e;
                  },
                );
              } else if (s.k === "cut")
                net.partition(...(pairs[s.pair] as unknown as [string, string]));
              else if (s.k === "heal") net.heal(...(pairs[s.pair] as unknown as [string, string]));
              else
                net.faults = {
                  drop: s.drop,
                  duplicate: s.dup,
                  jitterMs: s.jitter,
                  corrupt: s.corrupt,
                };
              await new Promise((r) => setTimeout(r, 30));
            }
            // Guaranteed hostile phase: every run sees drops, duplicates, corruption and reordering under load.
            net.healAll();
            net.faults = { drop: 0.25, duplicate: 0.25, jitterMs: 30, corrupt: 0.15 };
            for (let i = 0; i < 6; i++) {
              await w.f.kernel.append(task(`hostile-${String(i)}`));
              await new Promise((r) => setTimeout(r, 60));
            }
            // Eventual reconnection: heal everything; duplication and reordering continue, loss stops.
            net.healAll();
            net.faults = { ...NO_FAULTS, duplicate: 0.1, jitterMs: 15 };
            const all = [w.f, w.b, w.c, w.r];
            await waitFor(() => converged(all), 60_000, "convergence");
            expect(converged(all)).toBe(true);
            // The relay forwarded but never authored anything.
            expect(w.r.kernel.linearized().some((e) => e.header.dev === R.signer.deviceId)).toBe(
              false,
            );
          } finally {
            totals.dropped += net.stats.dropped;
            totals.duplicated += net.stats.duplicated;
            totals.corrupted += net.stats.corrupted;
            for (const x of Object.values(by))
              for (const s of x.node.status().sessions) totals.retries += s.stats.batchesRetried;
            for (const k of keepers) k.stop();
            for (const x of Object.values(by)) x.node.close();
          }
        },
      ),
      { numRuns: 20, interruptAfterTimeLimit: 500_000 },
    );
    // The faults really happened across the runs (the property is not vacuous).
    expect(totals.dropped).toBeGreaterThan(0);
    expect(totals.duplicated).toBeGreaterThan(0);
    expect(totals.corrupted).toBeGreaterThan(0);
    expect(totals.retries).toBeGreaterThan(0); // dropped batches were really retried
  }, 900_000);
});

describe("store-and-forward and recovery", () => {
  it("relays events between replicas that never meet, through a viewer-only relay", async () => {
    const { f, c, r } = await world();
    const net = new LoopbackNetwork(11);
    await f.kernel.append(task("from-founder"));
    connect(net, f, r);
    await waitFor(
      () => r.kernel.get("rm_tasks", "from-founder") !== undefined,
      10_000,
      "relay received",
    );
    net.partition("f", "r");
    connect(net, r, c);
    await waitFor(
      () => c.kernel.get("rm_tasks", "from-founder") !== undefined,
      10_000,
      "carried to c",
    );
    await c.kernel.append({
      type: "incident.declared",
      aggregate: { type: "incident", id: "i1" },
      payload: { title: "Flood", severity: 4, assetId: null },
    });
    await waitFor(() => r.kernel.get("rm_incidents", "i1") !== undefined, 10_000, "back to relay");
    net.partition("r", "c");
    net.heal("f", "r");
    connect(net, r, f);
    await waitFor(
      () => f.kernel.get("rm_incidents", "i1") !== undefined,
      10_000,
      "founder got c's incident via relay",
    );
    // A relay cannot inject: its own writes are refused locally and would be quarantined remotely.
    await expect(r.kernel.append(task("relay-forged"))).rejects.toMatchObject({
      code: "AuthzError",
    });
  });

  it("recovers missing causal dependencies by WANT from a peer that has them", async () => {
    const { f, b, c } = await world();
    const net = new LoopbackNetwork(12);
    connect(net, f, b);
    await f.kernel.append(task("dep"));
    await waitFor(() => b.kernel.get("rm_tasks", "dep") !== undefined, 10_000, "b has dep");
    const dependent = await b.kernel.append({
      type: "task.assigned",
      aggregate: { type: "task", id: "dep" },
      payload: { assignee: "maria" },
    });
    // C receives only the dependent event (e.g. from a partial bundle): it waits as pending.
    const out = await c.kernel.ingest([dependent]);
    expect(out[0]?.result).toBe("pending");
    expect(c.kernel.missingDependencies().length).toBeGreaterThan(0);
    const [sc] = connect(net, c, b);
    await waitFor(
      () => c.kernel.eventStatus(dependent.id) === "VALID",
      10_000,
      "dependency recovered",
    );
    expect(c.kernel.status().pending).toBe(0);
    expect(sc.stats.wantsSent + sc.stats.eventsReceived).toBeGreaterThan(0);
  });

  it("never exceeds the in-flight window (backpressure) and resumes after a failed transfer", async () => {
    const f = await founder([B], { maxInFlight: 2, maxBatchEvents: 5, ackTimeoutMs: 400 });
    const b = await replica("b", B.signer, B.actor, { maxInFlight: 2, maxBatchEvents: 5 });
    await b.kernel.ingest(f.kernel.linearized());
    for (let i = 0; i < 60; i++) await f.kernel.append(task(`bulk-${String(i)}`));
    const net = new LoopbackNetwork(13);
    const [la, lb] = net.link("f", "b");
    let unacked = 0;
    let maxUnacked = 0;
    const counting: Link = {
      onMessage: null,
      onClose: null,
      send(bytes) {
        la.send(bytes);
      },
      bufferedAmount: () => la.bufferedAmount(),
      close: (r) => {
        la.close(r);
      },
    };
    la.onMessage = (m) => counting.onMessage?.(m);
    la.onClose = (r) => counting.onClose?.(r);
    const sf = f.node.attach(counting, "I", TRANSPORTS.loopback);
    b.node.attach(lb, "R", TRANSPORTS.loopback);
    const poll = setInterval(() => {
      unacked = sf.inFlightEvents();
      maxUnacked = Math.max(maxUnacked, unacked);
    }, 1);
    // Kill the transfer part-way, then reconnect: only the remainder is sent.
    await waitFor(() => b.kernel.status().events > 20, 20_000, "partial transfer");
    net.partition("f", "b");
    const partial = b.kernel.status().events;
    net.heal("f", "b");
    connect(net, f, b);
    await waitFor(() => converged([f, b]), 20_000, "resumed");
    clearInterval(poll);
    expect(maxUnacked).toBeLessThanOrEqual(2 * 5);
    expect(partial).toBeLessThan(f.kernel.status().events);
  });

  it("ignores injected duplicate and replayed sealed frames", async () => {
    const f = await founder([B]);
    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    const net = new LoopbackNetwork(14);
    const [la, lb] = net.link("b", "f");
    const captured: Uint8Array[] = [];
    const tap: Link = {
      onMessage: null,
      onClose: null,
      send(bytes) {
        captured.push(bytes);
        la.send(bytes);
      },
      bufferedAmount: () => 0,
      close: (r) => {
        la.close(r);
      },
    };
    la.onMessage = (m) => tap.onMessage?.(m);
    la.onClose = (r) => tap.onClose?.(r);
    const sf = f.node.attach(lb, "R", TRANSPORTS.loopback);
    b.node.attach(tap, "I", TRANSPORTS.loopback);
    await b.kernel.append(task("once"));
    await waitFor(() => f.kernel.get("rm_tasks", "once") !== undefined, 10_000, "delivered");
    const before = f.kernel.stateHash();
    for (const frame of captured.filter((c) => new TextDecoder().decode(c).startsWith('{"t":"S"')))
      la.send(frame);
    await new Promise((r) => setTimeout(r, 300));
    expect(sf.stats.duplicatesDropped).toBeGreaterThan(0);
    expect(f.kernel.stateHash()).toBe(before);
    expect(sf.state).not.toBe("closed");
    expect(WS).toBe("ws-relay");
    expect(encodeFrame({ t: "x" }).length).toBe(9);
  });
});
