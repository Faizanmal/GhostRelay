"use client";
/**
 * Blackout Labs (spec BL-09): run a controlled network experiment on three in-memory lab nodes. Each node
 * is a real Ghost Kernel with its own device key and signed ledger, synchronized by real RelayNet sessions.
 * Only the network between them is SIMULATED (in-memory loopback with injected faults). Nothing outside this
 * tab is touched, and everything is discarded when the run ends.
 */
import "@/lib/zod-csp";
import {
  labUnsupportedReason,
  listScenarios,
  reportToJSON,
  runLabExperiment,
  type ExperimentReport,
  type LabLogEntry,
  type LabSnapshot,
} from "@ghostrelay/blackout";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Badge, Button, Card, ErrorText, Notice } from "@/components/ui";

const SCOPE = { nodeIds: ["site-a", "site-b", "site-c"] };

export default function LabPage() {
  const scenarios = useMemo(
    () =>
      listScenarios().map((s) => {
        const def = s.createExperiment(SCOPE);
        return { s, def, unsupported: labUnsupportedReason(def) };
      }),
    [],
  );
  const [selected, setSelected] = useState(scenarios.find((x) => !x.unsupported)?.s.id ?? "");
  const [log, setLog] = useState<LabLogEntry[]>([]);
  const [snap, setSnap] = useState<LabSnapshot | null>(null);
  const [report, setReport] = useState<ExperimentReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const current = scenarios.find((x) => x.s.id === selected);

  const start = () => {
    if (!current || current.unsupported) return;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setRunning(true);
    setLog([]);
    setSnap(null);
    setReport(null);
    setError(null);
    // A fresh definition per run, so ids and timestamps belong to this run.
    runLabExperiment(current.s.createExperiment(SCOPE), {
      faultHoldMs: 3000,
      writesPerNode: 5,
      signal: ctl.signal,
      onLog: (e) => setLog((l) => [...l, e]),
      onSnapshot: setSnap,
    })
      .then((r) => setReport(r.report))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setRunning(false);
        abortRef.current = null;
      });
  };

  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([reportToJSON(report)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.runId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">
          Blackout Labs · controlled resilience tests
        </p>
        <h1 className="text-2xl font-semibold">Run an outage experiment</h1>
        <p className="text-sm text-muted">
          Three lab nodes with their own device keys and signed ledgers sync over RelayNet. You
          inject a fault, the nodes keep working, then the lab removes the fault and measures
          whether they converge.{" "}
          <Link className="text-accent-fg underline" href="/">
            Home
          </Link>
        </p>
      </header>

      <Notice tone="warn">
        <Badge tone="SIMULATED">SIMULATED</Badge> network. The nodes, keys, signatures and sync
        sessions are real GhostRelay code running in this tab; the links between them are in-memory,
        so faults never reach a real network or device. Lab mode: every node is created for this run
        and discarded after it.
      </Notice>

      <Card title="1. Choose a scenario">
        <fieldset className="flex flex-col gap-2" disabled={running}>
          <legend className="sr-only">Scenario</legend>
          {scenarios.map(({ s, unsupported }) => (
            <label
              key={s.id}
              className={`flex items-start gap-3 rounded-md border border-border p-3 ${unsupported ? "opacity-70" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="scenario"
                value={s.id}
                checked={selected === s.id}
                disabled={unsupported !== null}
                onChange={() => setSelected(s.id)}
                className="mt-1"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{s.name}</span>
                <span className="text-sm text-muted">{s.description}</span>
                {unsupported && (
                  <span className="text-xs text-warn">
                    Not runnable in the browser lab: {unsupported}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card title="2. Run">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={start} disabled={running || !current || current.unsupported !== null}>
            {running ? "Running…" : "Start experiment"}
          </Button>
          <Button variant="danger" onClick={() => abortRef.current?.abort()} disabled={!running}>
            Abort and remove faults
          </Button>
          {snap && (
            <span role="status" className="text-sm" data-testid="lab-state">
              state: <strong>{snap.state}</strong> ·{" "}
              {snap.converged ? "nodes agree" : "nodes diverged"}
            </span>
          )}
        </div>
        <ErrorText message={error} />
        {snap && (
          <div
            className="mt-4 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="Lab node status"
          >
            <table className="w-full text-sm" aria-label="Lab nodes">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-1 pr-4">Node</th>
                  <th className="py-1 pr-4">Signed events</th>
                  <th className="py-1 pr-4">State hash</th>
                  <th className="py-1 pr-4">Live sessions</th>
                </tr>
              </thead>
              <tbody>
                {snap.nodes.map((n) => (
                  <tr key={n.nodeId} className="border-t border-border">
                    <td className="py-1 pr-4">{n.nodeId}</td>
                    <td className="py-1 pr-4">{n.events}</td>
                    <td className="py-1 pr-4 font-mono">{n.stateHash}</td>
                    <td className="py-1 pr-4">{n.connectedPeers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted" data-testid="lab-link-stats">
              frames sent {snap.link.sent} · blocked by partition {snap.link.partitioned} · dropped{" "}
              {snap.link.dropped} · duplicated {snap.link.duplicated} · corrupted{" "}
              {snap.link.corrupted} · delayed {snap.link.delayed}
            </p>
          </div>
        )}
        {log.length > 0 && (
          <ol
            tabIndex={0}
            className="mt-4 flex max-h-72 flex-col gap-1 overflow-y-auto font-mono text-xs"
            aria-label="Run log"
          >
            {log.map((e, i) => (
              <li
                key={i}
                className={e.kind === "error" ? "text-bad" : e.kind === "fault" ? "text-warn" : ""}
              >
                {(e.atMs / 1000).toFixed(2)}s [{e.kind}] {e.text}
              </li>
            ))}
          </ol>
        )}
      </Card>

      {report && (
        <Card
          title={
            <span data-testid="lab-result">3. Report: {report.summary.pass ? "PASS" : "FAIL"}</span>
          }
          actions={
            <Button variant="secondary" size="sm" onClick={download}>
              Download JSON
            </Button>
          }
        >
          <p className="text-sm">
            {report.summary.assertionsPassed}/{report.summary.assertionCount} assertions passed
            {report.summary.convergenceTimeMs !== undefined &&
              ` · converged ${String(report.summary.convergenceTimeMs)} ms after the faults were removed`}
          </p>
          <pre
            tabIndex={0}
            aria-label="Report"
            className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border p-3 text-xs"
          >
            {report.markdown}
          </pre>
        </Card>
      )}
    </main>
  );
}
