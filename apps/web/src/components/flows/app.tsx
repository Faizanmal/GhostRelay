"use client";

import "@xyflow/react/dist/style.css";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CATALOG,
  NODE_TYPES,
  TEMPLATES,
  compile,
  publish,
  setEnabled,
  startManual,
  stepsOf,
  testRun,
  type GraphNode,
  type NodeType,
  type Step,
  type TestRunResult,
  type WorkflowGraph,
} from "@ghostrelay/flowengine";
import { Badge, Button, ErrorText, Notice } from "@/components/ui";
import type { FlowApp } from "@/lib/flows/runtime";
import { NodeConfig } from "./config";
import { InstanceDetail, InstanceList, STATUS_TONE } from "./instances";
import { nodeTypes, type FlowNode } from "./nodes";

type Tab = "node" | "validation" | "runs" | "versions" | "test" | "settings";

function useVersion(app: FlowApp): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((x) => x + 1);
    const a = app.subscribe(bump);
    const b = app.field.kernel.subscribe(bump);
    return () => {
      a();
      b();
    };
  }, [app]);
  return v;
}

const blank = (): WorkflowGraph => ({
  schemaVersion: 1,
  name: "New workflow",
  description: "",
  nodes: [
    {
      id: "start",
      type: "trigger.manual",
      label: "Start",
      position: { x: 0, y: 0 },
      config: { note: "" },
    },
  ],
  edges: [],
  allowedOrigins: [],
  budgets: { maxSteps: 100 },
});

const newDefId = () => `wf-${crypto.getRandomValues(new Uint32Array(1))[0]?.toString(36) ?? "x"}`;

export function FlowsApp({ app }: { app: FlowApp }) {
  // Re-renders on every ledger or runtime change; the row reads below are cheap projections.
  useVersion(app);
  const k = app.field.kernel;
  const defs = k
    .rows("wf_definitions")
    .sort((a, b) => String(a["name"]).localeCompare(String(b["name"])));
  const [defId, setDefId] = useState<string>(() => defs[0]?.id ?? newDefId());
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [graph, setGraph] = useState<WorkflowGraph>(() => initialGraph(app, defs[0]?.id ?? null));
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("node");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState("{}");
  const [test, setTest] = useState<TestRunResult | null>(null);
  const [testInput, setTestInput] = useState(
    '{"payload": {"entityId": "dr-02", "severity": "crit", "metric": "vibration", "value": 11800, "detail": "Drive vibration critical", "simulated": true}}',
  );
  const [testApprovals, setTestApprovals] = useState<"approve" | "reject" | "timeout">("approve");

  const def = k.get("wf_definitions", defId);
  const published = def ? k.get("wf_versions", `${defId}@${String(def["latest"])}`) : undefined;
  const dirty = !published || JSON.stringify(published["graph"]) !== JSON.stringify(graph);
  const compiled = useMemo(() => compile(graph), [graph]);
  const issues = compiled.issues;
  const errors = issues.filter((i) => i.severity === "error");
  const roles = k.memberRoles(app.field.signer.deviceId, app.field.meta.actor);
  const canEdit = ["owner", "admin", "operator"].some((r) => roles.has(r as never));
  const instances = k
    .rows("wf_instances")
    .filter((r) => r["defId"] === defId)
    .sort((a, b) => Number(b["startedAt"]) - Number(a["startedAt"]));
  const instance = instanceId ? k.get("wf_instances", instanceId) : undefined;
  const stepByNode = useMemo(() => {
    const m = new Map<string, Step>();
    if (instance) for (const s of stepsOf(instance)) m.set(s.nodeId, s);
    return m;
  }, [instance]);

  const update = useCallback(
    (g: WorkflowGraph) => {
      setGraph(g);
      app.saveDraft(defId, g);
    },
    [app, defId],
  );

  const open = (id: string) => {
    setDefId(id);
    setTemplateId(null);
    setGraph(initialGraph(app, id));
    setSelectedNode(null);
    setInstanceId(null);
    setTest(null);
  };

  const rfNodes: FlowNode[] = graph.nodes.map((n) => {
    const ir = compiled.ok ? compiled.ir.nodes[n.id] : undefined;
    const info = CATALOG[n.type];
    const step = stepByNode.get(n.id) ?? null;
    return {
      id: n.id,
      type: "flow",
      position: n.position,
      selected: selectedNode === n.id,
      data: {
        type: n.type,
        label: n.label,
        locality: ir?.locality ?? info.locality(n.config),
        risk: ir?.risk ?? info.risk(n.config),
        idempotency: ir?.idempotency ?? info.idempotency(n.config),
        errors: issues.filter((i) => i.nodeId === n.id && i.severity === "error").length,
        warnings: issues.filter((i) => i.nodeId === n.id && i.severity === "warning").length,
        step: step
          ? {
              state: step.state,
              attempts: step.attempts,
              port: step.port,
              deferReason: step.deferReason,
              deadReason: step.deadReason,
            }
          : null,
        current: instance?.["cursor"] === n.id,
      },
    };
  });
  const rfEdges: Edge[] = graph.edges.map((e) => {
    const taken =
      stepByNode.get(e.source)?.port === e.sourcePort &&
      stepByNode.get(e.source)?.state === "completed";
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourcePort,
      ...(CATALOG[graph.nodes.find((n) => n.id === e.source)?.type ?? "end"].ports.length > 1
        ? { label: e.sourcePort }
        : {}),
      animated: taken,
      ...(taken ? { style: { stroke: "#4ade80", strokeWidth: 2 } } : {}),
    };
  });

  const onNodesChange = (changes: NodeChange<FlowNode>[]) => {
    const moved = applyNodeChanges(changes, rfNodes);
    const pos = new Map(moved.map((n) => [n.id, n.position]));
    const removed = new Set(changes.filter((c) => c.type === "remove").map((c) => c.id));
    for (const c of changes) if (c.type === "select" && c.selected) setSelectedNode(c.id);
    if (!canEdit) return;
    if (changes.some((c) => c.type === "position" || c.type === "remove"))
      update({
        ...graph,
        nodes: graph.nodes
          .filter((n) => !removed.has(n.id))
          .map((n) => {
            const p = pos.get(n.id);
            return p ? { ...n, position: { x: Math.round(p.x), y: Math.round(p.y) } } : n;
          }),
        edges: graph.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
      });
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    if (!canEdit) return;
    const removed = new Set(changes.filter((c) => c.type === "remove").map((c) => c.id));
    if (removed.size) update({ ...graph, edges: graph.edges.filter((e) => !removed.has(e.id)) });
  };
  const onConnect = (c: Connection) => {
    if (!canEdit || !c.source || !c.target) return;
    const port = c.sourceHandle ?? "next";
    // One edge per port: a new connection replaces the old one.
    const edges = graph.edges.filter((e) => !(e.source === c.source && e.sourcePort === port));
    update({
      ...graph,
      edges: [
        ...edges,
        {
          id: `${c.source}-${port}-${c.target}`,
          source: c.source,
          sourcePort: port,
          target: c.target,
        },
      ],
    });
  };

  const addNode = (type: NodeType) => {
    const base = type.replace("trigger.", "").replace(/[^a-z]/g, "");
    let n = 1;
    while (graph.nodes.some((x) => x.id === `${base}${String(n)}`)) n++;
    const last = graph.nodes.at(-1)?.position ?? { x: 0, y: 0 };
    const node: GraphNode = {
      id: `${base}${String(n)}`,
      type,
      label: CATALOG[type].label,
      position: { x: last.x + 40, y: last.y + 120 },
      config: structuredClone(CATALOG[type].defaults),
    };
    update({ ...graph, nodes: [...graph.nodes, node] });
    setSelectedNode(node.id);
    setTab("node");
  };

  const run = (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    setNotice(null);
    fn().then(
      () => ok && setNotice(ok),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  };

  const sel = graph.nodes.find((n) => n.id === selectedNode);
  const versions = k
    .rows("wf_versions")
    .filter((v) => v["defId"] === defId)
    .sort((a, b) => Number(b["version"]) - Number(a["version"]));
  const trigger = graph.nodes.find((n) => n.type.startsWith("trigger."));
  const net = app.connectivity;

  return (
    <div className="grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)_400px]">
      <aside className="flex flex-col gap-3 text-sm" aria-label="Workflows">
        <section>
          <h2 className="mb-1 text-xs uppercase tracking-wide text-muted">Workflows</h2>
          <ul className="flex flex-col gap-1" data-testid="workflow-list">
            {defs.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => open(d.id)}
                  className={`flex w-full items-center justify-between gap-1 rounded px-2 py-1 text-left hover:bg-border/40 ${d.id === defId ? "bg-border/50" : ""}`}
                >
                  <span className="truncate">{String(d["name"])}</span>
                  <span className="text-[10px] text-muted">
                    v{String(d["latest"])}
                    {d["enabled"] === true ? "" : " · off"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            className="mt-2 w-full"
            onClick={() => {
              const id = newDefId();
              setDefId(id);
              setTemplateId(null);
              setGraph(blank());
              setSelectedNode("start");
              setInstanceId(null);
            }}
          >
            New workflow
          </Button>
        </section>
        <section>
          <h2 className="mb-1 text-xs uppercase tracking-wide text-muted">Templates</h2>
          <ul className="flex flex-col gap-2">
            {TEMPLATES.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="w-full rounded border border-border p-2 text-left text-xs hover:border-accent"
                  onClick={() => {
                    const id = newDefId();
                    setDefId(id);
                    setTemplateId(t.id);
                    const g = compile(t.graph);
                    setGraph(g.ok ? g.graph : blank());
                    setSelectedNode(null);
                    setInstanceId(null);
                    setTest(null);
                  }}
                  data-testid={`template-${t.id}`}
                >
                  <span className="block font-medium">{t.name}</span>
                  <span className="text-muted">{t.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-1 text-xs" data-testid="connectivity">
          <h2 className="text-xs uppercase tracking-wide text-muted">Connectivity</h2>
          <span>
            <Badge tone="active">offline-capable</Badge> always
          </span>
          <span>
            <Badge tone={net.available("edge") ? "active" : "revoked"}>edge</Badge>{" "}
            {net.available("edge") ? "reachable" : "unavailable"}
          </span>
          <span>
            <Badge tone={net.available("cloud") ? "active" : "revoked"}>cloud</Badge>{" "}
            {net.available("cloud") ? "reachable" : "unavailable"}
          </span>
          <p className="text-muted">
            Runtime {app.runtime.active ? "active" : "stopped"} · {app.runtime.inFlight.size} in
            flight
          </p>
        </section>
      </aside>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="min-w-56 flex-1 rounded border border-border bg-background px-2 py-1.5 text-sm font-medium"
            value={graph.name}
            onChange={(e) => update({ ...graph, name: e.target.value })}
            aria-label="Workflow name"
            disabled={!canEdit}
            data-testid="workflow-name"
          />
          <Badge tone={errors.length ? "revoked" : "active"}>
            {errors.length ? `${String(errors.length)} errors` : "valid"}
          </Badge>
          {dirty ? (
            <Badge tone="pending">unpublished changes</Badge>
          ) : (
            <Badge tone="expired">published v{String(def?.["latest"])}</Badge>
          )}
          <Button
            disabled={!canEdit || errors.length > 0 || !dirty}
            onClick={() =>
              run(async () => {
                const r = await publish(app.ctx(), { defId, graph, templateId });
                app.dropDraft(defId);
                setNotice(`Published version ${String(r.version)} (IR ${r.irHash.slice(0, 10)}…)`);
              })
            }
            data-testid="publish"
          >
            Publish
          </Button>
          {def && (
            <Button
              variant="secondary"
              disabled={!canEdit}
              onClick={() => run(() => setEnabled(app.ctx(), defId, def["enabled"] !== true))}
            >
              {def["enabled"] === true ? "Disable" : "Enable"}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label="Add node">
          {NODE_TYPES.filter((t) => !t.startsWith("trigger.") || !trigger).map((t) => (
            <button
              key={t}
              type="button"
              disabled={!canEdit}
              onClick={() => addNode(t)}
              className="rounded border border-border px-2 py-1 text-[11px] hover:border-accent disabled:opacity-50"
              data-testid={`add-${t}`}
            >
              + {CATALOG[t].label}
            </button>
          ))}
        </div>
        <div
          className="h-[64vh] min-h-[460px] rounded-lg border border-border"
          data-testid="flow-canvas"
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => {
              setSelectedNode(n.id);
              setTab("node");
            }}
            onPaneClick={() => setSelectedNode(null)}
            nodesDraggable={canEdit}
            nodesConnectable={canEdit}
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            colorMode="dark"
            fitView
            proOptions={{ hideAttribution: false }}
          >
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
        {notice && (
          <p className="text-sm text-ok" role="status">
            {notice}
          </p>
        )}
        <ErrorText message={error} />
        <p className="text-xs text-muted">
          Keyboard: Tab to a node, Enter to configure in the side panel, Delete to remove. Drafts
          are kept on this device until published; published versions are signed ledger events and
          sync with the workspace.
        </p>
      </section>

      <aside className="flex min-h-0 flex-col gap-2">
        <nav aria-label="Workflow panels" className="overflow-x-auto">
          <ul className="flex min-w-max gap-1 border-b border-border">
            {(
              [
                ["node", "Node"],
                ["validation", `Validation (${String(issues.length)})`],
                ["runs", `Runs (${String(instances.length)})`],
                ["versions", "Versions"],
                ["test", "Test run"],
                ["settings", "Settings"],
              ] as [Tab, string][]
            ).map(([t, label]) => (
              <li key={t}>
                <button
                  type="button"
                  onClick={() => setTab(t)}
                  aria-current={tab === t ? "page" : undefined}
                  className={`px-2 py-1.5 text-xs ${tab === t ? "border-b-2 border-accent" : "text-muted hover:text-foreground"}`}
                  data-testid={`ftab-${t}`}
                >
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="max-h-[72vh] overflow-auto pr-1 text-sm">
          {tab === "node" &&
            (sel ? (
              <NodeConfig
                key={sel.id}
                node={sel}
                issues={issues.filter((i) => i.nodeId === sel.id)}
                readOnly={!canEdit}
                onChange={(n) =>
                  update({ ...graph, nodes: graph.nodes.map((x) => (x.id === n.id ? n : x)) })
                }
                onDelete={() => {
                  update({
                    ...graph,
                    nodes: graph.nodes.filter((x) => x.id !== sel.id),
                    edges: graph.edges.filter((e) => e.source !== sel.id && e.target !== sel.id),
                  });
                  setSelectedNode(null);
                }}
              />
            ) : (
              <div className="flex flex-col gap-2 text-xs">
                <p className="text-muted">Select a node to configure it.</p>
                <label className="flex flex-col gap-1">
                  <span>Allowed HTTP origins (one per line)</span>
                  <textarea
                    className="min-h-16 rounded border border-border bg-background p-2 font-mono"
                    value={graph.allowedOrigins.join("\n")}
                    disabled={!canEdit}
                    onChange={(e) =>
                      update({
                        ...graph,
                        allowedOrigins: e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>Step budget per run</span>
                  <input
                    className="rounded border border-border bg-background px-2 py-1"
                    inputMode="numeric"
                    value={String(graph.budgets.maxSteps)}
                    disabled={!canEdit}
                    onChange={(e) =>
                      /^\d+$/.test(e.target.value) &&
                      update({ ...graph, budgets: { maxSteps: Number(e.target.value) } })
                    }
                  />
                </label>
              </div>
            ))}
          {tab === "validation" && (
            <ul className="flex flex-col gap-1 text-xs" data-testid="validation-list">
              {issues.length === 0 && (
                <li className="text-ok">
                  No issues. The graph compiles to IR{" "}
                  {compiled.ok ? compiled.ir.hash.slice(0, 12) : ""}….
                </li>
              )}
              {issues.map((i, n) => (
                <li key={n}>
                  <button
                    type="button"
                    className={`text-left hover:underline ${i.severity === "error" ? "text-bad" : "text-warn"}`}
                    onClick={() => {
                      if (i.nodeId) {
                        setSelectedNode(i.nodeId);
                        setTab("node");
                      }
                    }}
                  >
                    {i.nodeId ? <strong>{i.nodeId}: </strong> : null}
                    {i.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {tab === "runs" && (
            <div className="flex flex-col gap-3">
              {def && trigger?.type === "trigger.manual" && !dirty && (
                <div className="flex flex-col gap-1 text-xs">
                  <label className="flex flex-col gap-1">
                    <span>Input (JSON, available as trigger.input)</span>
                    <textarea
                      className="min-h-12 rounded border border-border bg-background p-2 font-mono"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                    />
                  </label>
                  <Button
                    onClick={() =>
                      run(async () => {
                        const id = await startManual(
                          app.ctx(),
                          defId,
                          JSON.parse(manualInput) as never,
                        );
                        setInstanceId(id);
                      })
                    }
                    data-testid="start-manual"
                  >
                    Start run
                  </Button>
                </div>
              )}
              {def && trigger?.type !== "trigger.manual" && (
                <p className="text-xs text-muted">
                  Runs start from the{" "}
                  {CATALOG[trigger?.type ?? "trigger.manual"].label.toLowerCase()} trigger while
                  this runtime is active.
                </p>
              )}
              <InstanceList rows={instances} selected={instanceId} onSelect={setInstanceId} />
              {instance && (
                <InstanceDetail
                  app={app}
                  row={instance}
                  canDecide={canEdit}
                  onSelectNode={setSelectedNode}
                />
              )}
            </div>
          )}
          {tab === "versions" && (
            <ul className="flex flex-col gap-2 text-xs" data-testid="version-list">
              {versions.length === 0 && <li className="text-muted">Not published yet.</li>}
              {versions.map((v) => (
                <li key={v.id} className="rounded border border-border p-2">
                  <div className="flex items-center justify-between">
                    <strong>v{String(v["version"])}</strong>
                    <Badge tone={v["valid"] === true ? "active" : "revoked"}>
                      {v["valid"] === true ? "valid" : "invalid"}
                    </Badge>
                  </div>
                  <p className="text-muted">
                    by {String(v["by"])} · {new Date(Number(v["at"])).toLocaleString()} · IR{" "}
                    {String(v["irHash"]).slice(0, 10)}…
                  </p>
                  <p className="text-muted">
                    {
                      k
                        .rows("wf_instances")
                        .filter((r) => r["defId"] === defId && r["version"] === v["version"]).length
                    }{" "}
                    runs
                  </p>
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    onClick={() => setGraph(v["graph"] as unknown as WorkflowGraph)}
                  >
                    Load into editor
                  </button>
                </li>
              ))}
            </ul>
          )}
          {tab === "test" && (
            <div className="flex flex-col gap-2 text-xs" data-testid="test-run">
              <Notice>
                Test runs use simulated connectors on a throwaway ledger: no task, incident,
                notification, HTTP request or AI call happens.
              </Notice>
              <label className="flex flex-col gap-1">
                <span>
                  {trigger?.type === "trigger.manual"
                    ? "Input (trigger.input)"
                    : "Trigger data (trigger.*)"}
                </span>
                <textarea
                  className="min-h-20 rounded border border-border bg-background p-2 font-mono"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2">
                Approvals
                <select
                  className="rounded border border-border bg-background px-1 py-1"
                  value={testApprovals}
                  onChange={(e) => setTestApprovals(e.target.value as "approve")}
                >
                  <option value="approve">approve</option>
                  <option value="reject">reject</option>
                  <option value="timeout">time out</option>
                </select>
              </label>
              <Button
                disabled={errors.length > 0}
                onClick={() =>
                  run(async () => {
                    const data = JSON.parse(testInput) as never;
                    setTest(
                      await testRun(
                        graph,
                        trigger?.type === "trigger.manual"
                          ? { input: data, approvals: testApprovals }
                          : { triggerData: data, approvals: testApprovals },
                      ),
                    );
                  })
                }
                data-testid="run-test"
              >
                Run test
              </Button>
              {test && (
                <div className="flex flex-col gap-1" data-testid="test-result">
                  <p>
                    <span className="rounded border border-warn px-1 text-[10px] text-warn">
                      TEST
                    </span>{" "}
                    status <Badge tone={STATUS_TONE[test.status]}>{test.status}</Badge>
                  </p>
                  <ol className="flex flex-col gap-1">
                    {test.steps.map((s) => (
                      <li key={s.key}>
                        <strong>{s.nodeId}</strong> {s.state}
                        {s.port && s.port !== "next" ? ` → ${s.port}` : ""}
                        <pre className="max-h-24 overflow-auto rounded bg-background p-1 text-[10px]">
                          {JSON.stringify(s.output)}
                        </pre>
                      </li>
                    ))}
                  </ol>
                  <p className="text-muted">
                    Simulated effects: {test.effects.map((e) => e.type).join(", ") || "none"}
                  </p>
                </div>
              )}
            </div>
          )}
          {tab === "settings" && <Settings app={app} />}
        </div>
      </aside>
    </div>
  );
}

function initialGraph(app: FlowApp, defId: string | null): WorkflowGraph {
  if (!defId) return blank();
  const draft = app.loadDraft(defId);
  if (draft) {
    const r = compile(draft);
    if (r.graph) return r.graph;
  }
  const d = app.field.kernel.get("wf_definitions", defId);
  const v = d ? app.field.kernel.get("wf_versions", `${defId}@${String(d["latest"])}`) : undefined;
  return (v?.["graph"] as unknown as WorkflowGraph | undefined) ?? blank();
}

function Settings({ app }: { app: FlowApp }) {
  const s = app.settings;
  const [origins, setOrigins] = useState(s.allowedOrigins.join("\n"));
  const [ai, setAi] = useState({
    baseUrl: s.ai.cloud?.baseUrl ?? s.ai.edge?.baseUrl ?? "",
    model: s.ai.cloud?.model ?? s.ai.edge?.model ?? "",
    apiKey: s.ai.cloud?.apiKey ?? "",
    where: s.ai.cloud ? "cloud" : "edge",
  });
  const notes = app.notifications();
  return (
    <div className="flex flex-col gap-3 text-xs" data-testid="flow-settings">
      <section className="flex flex-col gap-1">
        <h3 className="font-medium">Connectivity overrides (this device)</h3>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={s.cloud === "down"}
            onChange={(e) => app.updateSettings({ cloud: e.target.checked ? "down" : "auto" })}
            data-testid="force-cloud-down"
          />
          Treat the internet as unavailable (cloud steps queue)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={s.edge === "up"}
            onChange={(e) => app.updateSettings({ edge: e.target.checked ? "up" : "down" })}
            data-testid="edge-up"
          />
          LAN services (edge) are reachable
        </label>
      </section>
      <section className="flex flex-col gap-1">
        <h3 className="font-medium">Device HTTP allowlist</h3>
        <p className="text-muted">
          HTTP nodes run only for origins listed both here and in the workflow.
        </p>
        <textarea
          className="min-h-14 rounded border border-border bg-background p-2 font-mono"
          value={origins}
          onChange={(e) => setOrigins(e.target.value)}
          onBlur={() =>
            app.updateSettings({
              allowedOrigins: origins
                .split("\n")
                .map((x) => x.trim())
                .filter((x) => /^https?:\/\/[^/\s]+$/.test(x)),
            })
          }
        />
      </section>
      <section className="flex flex-col gap-1">
        <h3 className="font-medium">AI endpoint (OpenAI-compatible)</h3>
        <p className="text-muted">
          Not configured means AI steps wait. The key stays in this browser and is never written to
          the ledger.
        </p>
        <input
          className="rounded border border-border bg-background px-2 py-1"
          placeholder="http://127.0.0.1:11434/v1"
          value={ai.baseUrl}
          onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })}
        />
        <input
          className="rounded border border-border bg-background px-2 py-1"
          placeholder="model"
          value={ai.model}
          onChange={(e) => setAi({ ...ai, model: e.target.value })}
        />
        <input
          className="rounded border border-border bg-background px-2 py-1"
          placeholder="API key (optional)"
          type="password"
          value={ai.apiKey}
          onChange={(e) => setAi({ ...ai, apiKey: e.target.value })}
          autoComplete="off"
        />
        <select
          className="rounded border border-border bg-background px-1 py-1"
          value={ai.where}
          onChange={(e) => setAi({ ...ai, where: e.target.value })}
        >
          <option value="edge">serves edge-located AI nodes</option>
          <option value="cloud">serves cloud-located AI nodes</option>
        </select>
        <Button
          variant="secondary"
          onClick={() => {
            const ep =
              ai.baseUrl && ai.model
                ? {
                    baseUrl: ai.baseUrl,
                    model: ai.model,
                    ...(ai.apiKey ? { apiKey: ai.apiKey } : {}),
                  }
                : null;
            app.updateSettings({
              ai: ai.where === "cloud" ? { ...s.ai, cloud: ep } : { ...s.ai, edge: ep },
            });
          }}
        >
          Save AI endpoint
        </Button>
      </section>
      <section className="flex flex-col gap-1" data-testid="notifications">
        <h3 className="font-medium">Notifications on this device ({notes.length})</h3>
        <ul className="flex flex-col gap-1">
          {notes.slice(0, 20).map((n) => (
            <li key={n.id} className="rounded border border-border p-1.5">
              <strong>{n.title}</strong>{" "}
              <span className="text-muted">{new Date(n.at).toLocaleTimeString()}</span>
              {n.body && <p className="whitespace-pre-wrap text-muted">{n.body}</p>}
            </li>
          ))}
        </ul>
      </section>
      {app.runtime.stats.errors.length > 0 && (
        <section>
          <h3 className="font-medium">Runtime errors</h3>
          <ul className="text-bad">
            {app.runtime.stats.errors.slice(-10).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
