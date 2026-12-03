/**
 * Blackout Labs: in-process lab harness (spec BL-04, BL-07, BL-09 backend).
 *
 * Runs a network experiment end to end on real GhostRelay components: each lab node is a Ghost Kernel with
 * its own Ed25519 device key and signed hash-chained ledger, synchronized by RelayNet sessions (X25519 +
 * XChaCha20-Poly1305 sealed frames). Only the network is SIMULATED: nodes are connected by an in-memory
 * loopback network whose frames pass through `faultyLink`. Everything runs in memory and is discarded after
 * the run, which is what makes this lab mode safe (no production node, ledger or link is touched).
 *
 * Supported: partition, drop, duplicate, reorder, delay, corrupt faults; convergence-time and no-data-loss
 * assertions. Scenarios needing other faults (clock skew, inference down, sensor loss, revocation) are
 * reported as not runnable here instead of being faked.
 */
import {
  Kernel,
  MemoryPersistence,
  softwareSigner,
  type Role,
  type Signer,
} from "@ghostrelay/kernel/core";
import { LoopbackNetwork, Reconnector, SyncNode, TRANSPORTS } from "@ghostrelay/relaynet";
import type {
  AssertionResult,
  ExperimentDefinition,
  ExperimentReport,
  ExperimentRun,
} from "../definition/types";
import { generateReport } from "../report/index";
import { ExperimentRunner } from "../runner/index";
import { emptyStats, faultyLink, type LinkFaultStats } from "./link";

export { faultyLink, emptyStats, type LinkLike, type LinkFaultStats } from "./link";

const LAB_FAULTS = new Set(["partition", "drop", "duplicate", "reorder", "delay", "corrupt"]);
const LAB_ASSERTIONS = new Set(["convergence-time", "no-data-loss"]);

/** Why a definition cannot run in this lab, or null if it can. */
export function labUnsupportedReason(def: ExperimentDefinition): string | null {
  const faults = def.faults.filter((f) => !LAB_FAULTS.has(f.kind)).map((f) => f.kind);
  const asserts = def.assertions.filter((a) => !LAB_ASSERTIONS.has(a.kind)).map((a) => a.kind);
  if (faults.length) return `needs fault adapters not in the browser lab: ${faults.join(", ")}`;
  if (asserts.length) return `needs assertions not in the browser lab: ${asserts.join(", ")}`;
  if (def.scope.nodeIds.length < 2) return "needs at least two nodes";
  return null;
}

export type LabLogKind = "info" | "fault" | "write" | "assert" | "state" | "error";
export interface LabLogEntry {
  atMs: number;
  kind: LabLogKind;
  text: string;
}

export interface LabNodeStatus {
  nodeId: string;
  actor: string;
  events: number;
  stateHash: string;
  connectedPeers: number;
  pending: number;
}

export interface LabSnapshot {
  state: ExperimentRun["state"];
  nodes: LabNodeStatus[];
  link: LinkFaultStats;
  converged: boolean;
}

export interface LabOptions {
  /** How long faults stay active while nodes keep writing (bounded by the definition's watchdog). */
  faultHoldMs?: number;
  writesPerNode?: number;
  onLog?: (entry: LabLogEntry) => void;
  onSnapshot?: (snap: LabSnapshot) => void;
  signal?: AbortSignal;
}

export interface LabResult {
  run: ExperimentRun;
  report: ExperimentReport;
  link: LinkFaultStats;
  aborted: boolean;
}

interface LabNode {
  id: string;
  actor: string;
  signer: Signer;
  kernel: Kernel;
  node: SyncNode;
  authored: string[];
}

/** Session timeouts short enough for a run measured in seconds. */
const LAB_LIMITS = {
  ackTimeoutMs: 150,
  maxRetries: 12,
  handshakeTimeoutMs: 3000,
  idleTimeoutMs: 20_000,
  pingIntervalMs: 2000,
  violationsBeforeClose: 50,
  peerQuarantineMs: 200,
};

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`lab invariant broken: missing ${what}`);
  return value;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function randomSigner(): Signer {
  const seed = new Uint8Array(32);
  crypto.getRandomValues(seed);
  return softwareSigner(seed);
}

function converged(nodes: readonly LabNode[]): boolean {
  const first = nodes[0];
  if (!first) return true;
  const ids = first.kernel
    .linearized()
    .map((e) => e.id)
    .join(",");
  const hash = first.kernel.stateHash();
  return nodes.every(
    (n) =>
      n.kernel.stateHash() === hash &&
      n.kernel.status().pending === 0 &&
      n.kernel
        .linearized()
        .map((e) => e.id)
        .join(",") === ids,
  );
}

/**
 * Run one experiment definition in the lab. Every number in the result is measured during this call.
 */
export async function runLabExperiment(
  def: ExperimentDefinition,
  opts: LabOptions = {},
): Promise<LabResult> {
  const unsupported = labUnsupportedReason(def);
  if (unsupported) throw new Error(`experiment ${def.id} cannot run in the lab: ${unsupported}`);
  const t0 = Date.now();
  const log = (kind: LabLogKind, text: string) =>
    opts.onLog?.({ atMs: Date.now() - t0, kind, text });
  const runner = new ExperimentRunner(def);
  const ids = def.scope.nodeIds;
  const ws = `lab-${def.id}`.slice(0, 120).replace(/[^A-Za-z0-9_.:-]/g, "-");
  const stats = emptyStats();
  const net = new LoopbackNetwork(def.seed ?? 1);
  const keepers: Reconnector[] = [];
  const nodes: LabNode[] = [];
  let aborted = false;

  const snapshot = () =>
    opts.onSnapshot?.({
      state: runner.getState(),
      link: { ...stats },
      converged: converged(nodes),
      nodes: nodes.map((n) => {
        const st = n.node.status();
        return {
          nodeId: n.id,
          actor: n.actor,
          events: n.kernel.linearized().length,
          stateHash: n.kernel.stateHash().slice(0, 12),
          connectedPeers: st.sessions.filter((s) => s.state === "syncing" || s.state === "in-sync")
            .length,
          pending: n.kernel.status().pending,
        };
      }),
    });

  try {
    // 1. Lab nodes: fresh keys, fresh in-memory ledgers. The first node founds the workspace.
    const signers = ids.map(() => randomSigner());
    const founderSigner = must(signers[0], "founder signer");
    const anchors = { [founderSigner.deviceId]: "lab-admin" };
    for (const [i, id] of ids.entries()) {
      const signer = must(signers[i], "signer");
      const actor = i === 0 ? "lab-admin" : `lab-operator-${String(i)}`;
      const kernel = await Kernel.open({
        workspaceId: ws,
        persistence: new MemoryPersistence(),
        anchors,
        signer,
        actor,
      });
      const node = await SyncNode.create({
        kernel,
        signer,
        actor,
        workspaceId: ws,
        limits: LAB_LIMITS,
      });
      nodes.push({ id, actor, signer, kernel, node, authored: [] });
    }
    const founder = must(nodes[0], "founder node");
    await founder.kernel.append({
      type: "workspace.created",
      aggregate: { type: "workspace", id: ws },
      payload: { name: def.title.slice(0, 80) },
    });
    await founder.kernel.append({
      type: "workspace.site.defined",
      aggregate: { type: "workspace", id: ws },
      payload: { siteId: "lab-site", name: "Lab site" },
    });
    for (const n of nodes.slice(1)) {
      await founder.kernel.append({
        type: "workspace.device.admitted",
        aggregate: { type: "workspace", id: ws },
        payload: {
          device: n.signer.deviceId,
          actor: n.actor,
          roles: ["operator"] as Role[],
          label: n.id,
        },
      });
    }
    const genesis = founder.kernel.linearized();
    for (const n of nodes.slice(1)) await n.kernel.ingest(genesis);
    log(
      "info",
      `${String(nodes.length)} lab nodes created with fresh device keys; workspace ${ws}`,
    );

    // 2. Arm: every node in scope is an in-memory lab node.
    await runner.arm(ids);
    log("state", "armed (lab mode: in-memory nodes only)");

    // 3. Full mesh over the loopback network, each end decorated with its node's fault injector.
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const a = must(nodes[i], "node");
        const b = must(nodes[j], "node");
        const rc = new Reconnector(
          () => {
            const [la, lb] = net.link(a.id, b.id);
            b.node.attach(
              faultyLink(lb, b.id, a.id, must(runner.getFaultInjector(b.id), "injector"), stats),
              "R",
              TRANSPORTS.loopback,
            );
            return Promise.resolve(
              faultyLink(la, a.id, b.id, must(runner.getFaultInjector(a.id), "injector"), stats),
            );
          },
          (link) => {
            a.node.attach(link, "I", TRANSPORTS.loopback);
          },
          { baseMs: 50, maxMs: 500 },
        );
        rc.start();
        keepers.push(rc);
      }

    // 4. Baseline: all nodes agree before any fault.
    const baseDeadline = Date.now() + 15_000;
    while (!converged(nodes)) {
      if (Date.now() > baseDeadline) throw new Error("baseline did not converge within 15 s");
      await sleep(50);
    }
    for (const n of nodes) runner.recordNodeState(n.id, { stateHashBefore: n.kernel.stateHash() });
    log(
      "state",
      `baseline converged: ${String(founder.kernel.linearized().length)} events on every node`,
    );
    snapshot();

    // 5. Inject faults and keep writing on every node.
    await runner.start();
    for (const f of def.faults) log("fault", `injected ${describeFault(f)}`);
    const hold = Math.min(opts.faultHoldMs ?? 3000, Math.max(500, def.maxDurationMs - 5000));
    const writes = opts.writesPerNode ?? 5;
    const stepMs = Math.max(50, Math.floor(hold / writes));
    for (let w = 0; w < writes && !opts.signal?.aborted; w++) {
      for (const n of nodes) {
        const e = await n.kernel.append({
          type: "task.created",
          aggregate: { type: "task", id: `${n.id}-t${String(w)}`.slice(0, 120) },
          payload: {
            title: `Lab write ${String(w + 1)} on ${n.id}`,
            siteId: "lab-site",
            assetId: null,
            priority: "normal",
          },
        });
        n.authored.push(e.id);
        runner.recordEvent(n.id, e.id, "valid");
      }
      log(
        "write",
        `round ${String(w + 1)}/${String(writes)}: each node signed one event while faulted`,
      );
      snapshot();
      await sleep(stepMs);
    }

    if (opts.signal?.aborted) {
      await runner.abort();
      aborted = true;
      log("state", "aborted by operator: faults removed");
    } else {
      // 6. Remove faults and verify restoration: the probe is real convergence of all nodes.
      log("state", "restoring: faults removed, waiting for convergence");
      let ticks = 0;
      await runner.restore(() => {
        if (++ticks % 10 === 0) snapshot();
        return converged(nodes);
      });
      const run = runner.getRun();
      const done = converged(nodes);
      const durationMs =
        run.restoreStartedAtMs !== undefined ? Date.now() - run.restoreStartedAtMs : undefined;
      for (const n of nodes)
        runner.recordNodeState(n.id, {
          stateHashAfter: n.kernel.stateHash(),
          ...(done && durationMs !== undefined ? { convergedAtMs: durationMs } : {}),
        });
      log(
        "state",
        done
          ? `converged ${String(durationMs)} ms after the faults were removed`
          : `not converged within ${String(def.rollback?.restoreTimeoutMs ?? 10000)} ms`,
      );
      snapshot();

      // 7. Assertions on what the nodes actually hold.
      const results: AssertionResult[] = await runner.evaluateAssertions(
        { kind: "position", k: founder.kernel.linearized().length },
        {
          nodeStates: new Map(nodes.map((n) => [n.id, n.kernel.stateHash()])),
          eventSetsByNode: new Map(
            nodes.map((n) => [n.id, new Set(n.kernel.linearized().map((e) => e.id))]),
          ),
          approvalStates: new Map(),
          suspectDevices: new Set(),
          uiStatusByNode: new Map(),
        },
      );
      // no-data-loss compares sets; also check that every authored event reached every node.
      const allAuthored = nodes.flatMap((n) => n.authored);
      const missing = nodes.flatMap((n) => {
        const have = new Set(n.kernel.linearized().map((e) => e.id));
        return allAuthored
          .filter((id) => !have.has(id))
          .map((id) => `${n.id} lacks ${id.slice(0, 8)}`);
      });
      log(
        "assert",
        missing.length === 0
          ? `all ${String(allAuthored.length)} events written during the faults are on every node`
          : `${String(missing.length)} missing: ${missing.slice(0, 3).join("; ")}`,
      );
      for (const r of results) log("assert", `${r.pass ? "PASS" : "FAIL"} ${r.kind}: ${r.reason}`);
    }
  } catch (error) {
    log("error", error instanceof Error ? error.message : String(error));
    if (runner.getState() === "running" || runner.getState() === "restoring") await runner.abort();
    throw error;
  } finally {
    for (const k of keepers) k.stop();
    for (const n of nodes) n.node.close();
  }

  const run = runner.getRun();
  const report = generateReport(run);
  log("info", `report generated: ${report.summary.pass ? "PASS" : "FAIL"}`);
  return { run, report, link: { ...stats }, aborted };
}

function describeFault(f: ExperimentDefinition["faults"][number]): string {
  switch (f.kind) {
    case "partition":
      return `partition (${f.blocked.map((b) => `${b.from}→${b.to}`).join(", ")})`;
    case "drop":
    case "duplicate":
    case "corrupt":
      return `${f.kind} ${String(Math.round(f.rate * 100))}% on ${f.nodeIds.join(", ")}`;
    case "reorder":
      return `reorder up to ${String(f.maxDelayMs)} ms on ${f.nodeIds.join(", ")}`;
    case "delay":
      return `delay ${String(f.minMs)}-${String(f.maxMs)} ms on ${f.nodeIds.join(", ")}`;
    default:
      return f.kind;
  }
}
