/**
 * Kernel benchmark workload, runnable in Node (vitest) and in a browser bundle (Chromium via Playwright).
 * Imports kernel modules directly (not the package index) so the browser bundle does not pull in Automerge.
 */
import { nobleStrictVerifier, softwareSigner, type Signer, type Verifier } from "../src/codec";
import { Kernel } from "../src/kernel";
import type { SignedEvent } from "../src/envelope";
import type { Persistence } from "../src/persistence/port";

export const WS = "ws-bench";

export function benchSigner(n: number): Signer {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[31] = 42;
  return softwareSigner(seed);
}

const ANCHOR = { signer: benchSigner(1), actor: "anchor" };
const MEMBERS = [
  { signer: benchSigner(2), actor: "op-a", roles: ["operator"] },
  { signer: benchSigner(3), actor: "op-b", roles: ["operator"] },
  { signer: benchSigner(4), actor: "field-c", roles: ["field"] },
];

export function anchors(): Record<string, string> {
  return { [ANCHOR.signer.deviceId]: ANCHOR.actor };
}

let wall = 1_800_000_000_000;
const clock = () => ++wall;

/** Three devices write a realistic mix (tasks, assets, inspections, incidents) and sync every 20 writes. */
export async function generate(
  total: number,
  persistence: () => Persistence,
  verifier: Verifier = nobleStrictVerifier,
): Promise<SignedEvent[]> {
  const anchor = await Kernel.open({
    workspaceId: WS,
    persistence: persistence(),
    anchors: anchors(),
    signer: ANCHOR.signer,
    actor: ANCHOR.actor,
    clock,
    verifier,
  });
  await anchor.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "Bench" },
  });
  for (let s = 0; s < 4; s++)
    await anchor.append({
      type: "workspace.site.defined",
      aggregate: { type: "workspace", id: WS },
      payload: { siteId: `site-${String(s)}`, name: `Site ${String(s)}` },
    });
  for (const m of MEMBERS) {
    await anchor.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: m.signer.deviceId, actor: m.actor, roles: m.roles, label: m.actor },
    });
  }
  const devices: Kernel[] = [];
  for (const m of MEMBERS) {
    const k = await Kernel.open({
      workspaceId: WS,
      persistence: persistence(),
      anchors: anchors(),
      signer: m.signer,
      actor: m.actor,
      clock,
      verifier,
    });
    await k.ingest(anchor.linearized());
    devices.push(k);
  }
  let n = 0;
  const statuses = ["operational", "degraded", "out_of_service"];
  const writes = total - anchor.status().events;
  while (n < writes) {
    const d = n % 3;
    const k = devices[d];
    if (!k) throw new Error("device missing");
    const i = Math.floor(n / 3);
    const site = `site-${String(i % 4)}`;
    if (d === 2) {
      // field device: incidents, notes, checklists, findings
      const kind = i % 4;
      if (kind === 0)
        await k.append({
          type: "incident.declared",
          aggregate: { type: "incident", id: `inc-${String(i)}` },
          payload: { title: `Incident ${String(i)}`, severity: 1 + (i % 5), assetId: null },
        });
      else if (kind === 1)
        await k.append({
          type: "incident.note.added",
          aggregate: { type: "incident", id: `inc-${String(i - 1)}` },
          payload: { noteId: `n-${String(i)}`, text: "Crew on site, isolating supply." },
        });
      else if (kind === 2)
        await k
          .append({
            type: "asset.status.set",
            aggregate: { type: "asset", id: `asset-${String(i % 50)}` },
            payload: { status: "degraded", reason: "noise" },
          })
          .catch(() => undefined);
      else
        await k.append({
          type: "incident.severity.changed",
          aggregate: { type: "incident", id: `inc-${String(i - 3)}` },
          payload: { severity: 1 + ((i + 2) % 5) },
        });
    } else {
      const kind = i % 5;
      if (kind === 0)
        await k.append({
          type: "task.created",
          aggregate: { type: "task", id: `task-${String(d)}-${String(i)}` },
          payload: { title: `Task ${String(i)}`, siteId: site, assetId: null, priority: "normal" },
        });
      else if (kind === 1)
        await k.append({
          type: "task.assigned",
          aggregate: { type: "task", id: `task-${String(d)}-${String(i - 1)}` },
          payload: { assignee: `tech-${String(i % 7)}` },
        });
      else if (kind === 2)
        await k.append({
          type: "asset.registered",
          aggregate: { type: "asset", id: `asset-${String(d)}-${String(i)}` },
          payload: { name: `Asset ${String(i)}`, kind: "pump", siteId: site },
        });
      else if (kind === 3)
        await k.append({
          type: "asset.status.set",
          aggregate: { type: "asset", id: `asset-${String(d)}-${String(i - 1)}` },
          payload: { status: statuses[i % 3] ?? "operational", reason: "check" },
        });
      else
        await k.append({
          type: "task.status.changed",
          aggregate: { type: "task", id: `task-${String(d)}-${String(i - 4)}` },
          payload: { from: "assigned", to: "in_progress", note: "" },
        });
    }
    n++;
    if (n % 20 === 0) {
      for (const a of devices)
        for (const b of devices) if (a !== b) await b.ingest(a.missingFor(b.frontier()));
      for (const a of devices) await anchor.ingest(a.missingFor(anchor.frontier()));
    }
  }
  for (const a of devices) await anchor.ingest(a.missingFor(anchor.frontier()));
  return anchor.linearized();
}

export interface BenchResult {
  environment: string;
  verifier: string;
  events: number;
  ingest: { batchSize: number; ms: number; eventsPerSecond: number };
  ingestSingle: { events: number; ms: number; eventsPerSecond: number };
  append: { count: number; p50: number; p95: number; max: number };
  rebuild: { ms: number; eventsPerSecond: number };
  reopen: { ms: number; snapshotUsed: boolean };
  query: { index: string; count: number; rows: number; p50: number; p95: number }[];
  pointRead: { count: number; totalMs: number };
  readModelRows: number;
  stateHash: string;
}

function pct(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  return Number((s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0).toFixed(3));
}

const now = () => performance.now();

/** Measures ingestion, local appends, projection rebuild, reopen and local queries on one persistence. */
export async function measure(
  environment: string,
  events: SignedEvent[],
  makePersistence: (name: string) => Persistence,
  verifier: Verifier = nobleStrictVerifier,
): Promise<BenchResult> {
  const base = { workspaceId: WS, anchors: anchors(), clock, verifier };
  const p1 = makePersistence("bench-main");
  const k = await Kernel.open({ ...base, persistence: p1, snapshotEvery: 500 });
  const batchSize = 100;
  let t = now();
  for (let i = 0; i < events.length; i += batchSize) await k.ingest(events.slice(i, i + batchSize));
  const ingestMs = now() - t;
  if (k.status().events !== events.length)
    throw new Error(`ingested ${String(k.status().events)} of ${String(events.length)}`);
  const stateHash = k.stateHash();

  // Per-event commits (worst case: one transaction per event, e.g. live single-event sync).
  const single = events.slice(0, Math.min(500, events.length));
  const ks = await Kernel.open({ ...base, persistence: makePersistence("bench-single") });
  t = now();
  for (const e of single) await ks.ingest([e]);
  const singleMs = now() - t;

  // Optimistic local appends on a member device that holds the full ledger.
  const [member] = MEMBERS;
  if (!member) throw new Error("no member");
  const pm = makePersistence("bench-member");
  const km = await Kernel.open({
    ...base,
    persistence: pm,
    signer: member.signer,
    actor: member.actor,
  });
  for (let i = 0; i < events.length; i += 500) await km.ingest(events.slice(i, i + 500));
  const latencies: number[] = [];
  for (let i = 0; i < 200; i++) {
    const s = now();
    await km.append({
      type: "task.created",
      aggregate: { type: "task", id: `bench-local-${String(i)}` },
      payload: { title: "Local", siteId: "site-0", assetId: null, priority: "high" },
    });
    latencies.push(now() - s);
  }

  // Projection rebuild from the empty state (fold + rewrite of every read model).
  t = now();
  const rebuilt = await k.rebuild();
  const rebuildMs = now() - t;
  if (rebuilt !== stateHash) throw new Error("rebuild hash differs");

  // Cold start: open the same storage again (load, verify last 1000, snapshot + tail refold).
  await k.close();
  t = now();
  const reopened = await Kernel.open({
    ...base,
    persistence: makePersistence("bench-main"),
    snapshotEvery: 500,
  });
  const reopenMs = now() - t;
  if (reopened.stateHash() !== stateHash) throw new Error("reopen hash differs");

  // Local queries against persisted read models (indexes) and in-memory point reads.
  const queries: BenchResult["query"] = [];
  for (const [table, index, value] of [
    ["rm_tasks", "status", "assigned"],
    ["rm_tasks", "siteId", "site-1"],
    ["rm_assets", "status", "out_of_service"],
    ["rm_incidents", "severity", 5],
  ] as const) {
    const times: number[] = [];
    let rows = 0;
    for (let i = 0; i < 100; i++) {
      const s = now();
      rows = (await reopened.query(table, index, value)).length;
      times.push(now() - s);
    }
    queries.push({
      index: `${table}.${index}=${String(value)}`,
      count: times.length,
      rows,
      p50: pct(times, 50),
      p95: pct(times, 95),
    });
  }
  const ids = reopened.rows("rm_tasks").map((r) => r.id);
  t = now();
  for (let i = 0; i < 10_000; i++) reopened.get("rm_tasks", ids[i % ids.length] ?? "");
  const pointMs = now() - t;
  const readModelRows = [
    "rm_tasks",
    "rm_assets",
    "rm_incidents",
    "rm_inspections",
    "rm_devices",
    "rm_sites",
    "rm_workspace",
  ].reduce((s, table) => s + reopened.rows(table).length, 0);

  return {
    environment,
    verifier: verifier.name,
    events: events.length,
    ingest: {
      batchSize,
      ms: round(ingestMs),
      eventsPerSecond: round((events.length / ingestMs) * 1000),
    },
    ingestSingle: {
      events: single.length,
      ms: round(singleMs),
      eventsPerSecond: round((single.length / singleMs) * 1000),
    },
    append: {
      count: latencies.length,
      p50: pct(latencies, 50),
      p95: pct(latencies, 95),
      max: pct(latencies, 100),
    },
    rebuild: { ms: round(rebuildMs), eventsPerSecond: round((events.length / rebuildMs) * 1000) },
    reopen: { ms: round(reopenMs), snapshotUsed: reopened.status().recovery.snapshotUsed },
    query: queries,
    pointRead: { count: 10_000, totalMs: round(pointMs) },
    readModelRows,
    stateHash,
  };
}

function round(n: number): number {
  return Number(n.toFixed(1));
}
