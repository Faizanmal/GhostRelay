/**
 * Test runs (R9): execute a graph on a throwaway in-memory kernel with simulated connectors. Nothing is
 * appended to the real ledger and no external call is made. Approvals are auto-decided by the test operator
 * (a test-only signer) as the caller chooses, delays are skipped by advancing a virtual clock.
 */
import {
  asText,
  EventRegistry,
  Kernel,
  MemoryPersistence,
  WORKSPACE_EVENTS,
  softwareSigner,
  type Row,
} from "@ghostrelay/kernel/core";
import { publish, startManual, decideApproval } from "./commands";
import { compile, type Issue } from "./compile";
import { simulatedConnectors } from "./connectors";
import { FLOW_EVENTS } from "./events";
import type { Value } from "./expr";
import { flowProjector, stepsOf, TERMINAL, type Step } from "./projector";
import { FlowRuntime, instanceIdFor } from "./runtime";

export interface TestRunOptions {
  input?: Value;
  /** Data for event/threshold triggers (shape of the runtime's trigger data). */
  triggerData?: Value;
  approvals?: "approve" | "reject" | "timeout";
  maxPumps?: number;
}

export interface TestRunResult {
  ok: boolean;
  issues: Issue[];
  status: string;
  steps: Step[];
  effects: { type: string; input: Value; key: string }[];
  instance: Row | null;
  label: "TEST";
}

export async function testRun(graph: unknown, o: TestRunOptions = {}): Promise<TestRunResult> {
  const compiled = compile(graph);
  if (!compiled.ok)
    return {
      ok: false,
      issues: compiled.issues,
      status: "invalid",
      steps: [],
      effects: [],
      instance: null,
      label: "TEST",
    };
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const signer = softwareSigner(seed);
  const ws = "ws-testrun";
  let now = 1_800_000_000_000;
  const kernel = await Kernel.open({
    workspaceId: ws,
    persistence: new MemoryPersistence(),
    anchors: { [signer.deviceId]: "test-operator" },
    signer,
    actor: "test-operator",
    registry: new EventRegistry().register(...WORKSPACE_EVENTS, ...FLOW_EVENTS),
    projectors: [flowProjector],
    clock: () => now,
  });
  await kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: ws },
    payload: { name: "Test run" },
  });
  const effects: TestRunResult["effects"] = [];
  const ctx = { ledger: kernel, deviceId: signer.deviceId, now: () => now };
  const runtime = new FlowRuntime({
    ledger: kernel,
    deviceId: signer.deviceId,
    connectors: simulatedConnectors(effects),
    clock: () => now,
    tickMs: 0,
  });
  const { defId, version } = await publish(ctx, { graph: compiled.graph });
  await kernel.append({
    type: "workflow.definition.enabled",
    aggregate: { type: "wf_def", id: defId },
    payload: { enabled: false, at: now },
  });
  let instanceId: string;
  const trig = compiled.ir.nodes[compiled.ir.trigger];
  if (trig?.type === "trigger.manual") instanceId = await startManual(ctx, defId, o.input ?? null);
  else {
    instanceId = instanceIdFor(defId, version, "test");
    await kernel.append({
      type: "workflow.instance.started",
      aggregate: { type: "wf_instance", id: instanceId },
      payload: {
        defId,
        version,
        irHash: compiled.ir.hash,
        trigger: {
          kind: "test",
          eventId: null,
          slot: null,
          data: o.triggerData ?? o.input ?? null,
        },
        epoch: 1,
        at: now,
      },
    });
  }
  runtime.start();
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await runtime.pump();
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  for (let i = 0; i < (o.maxPumps ?? 60); i++) {
    await settle();
    const row = kernel.get("wf_instances", instanceId);
    if (!row || TERMINAL.has(asText(row["status"])) || row["status"] === "dead_letter") break;
    const cur = stepsOf(row).at(-1);
    if (cur?.state === "approval") {
      if (o.approvals === "timeout") now = (cur.approval?.expiresAt ?? now) + 1;
      else await decideApproval(ctx, instanceId, cur.key, o.approvals ?? "approve", "test run");
      continue;
    }
    // Skip delays and retry backoff on the virtual clock.
    const wait = cur?.until ?? cur?.retryAt ?? null;
    if (wait !== null && wait > now) now = wait;
  }
  runtime.stop();
  const row = kernel.get("wf_instances", instanceId) ?? null;
  return {
    ok: true,
    issues: compiled.issues,
    status: row ? asText(row["status"]) : "missing",
    steps: row ? stepsOf(row) : [],
    effects,
    instance: row,
    label: "TEST",
  };
}
