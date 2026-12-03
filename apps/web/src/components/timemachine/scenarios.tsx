"use client";
import { useMemo, useState } from "react";
import {
  overridesHash,
  type AlternativesComparison,
  type Cut,
  type Override,
  type ScenarioDefinition,
  type ScenarioResult,
  type StoredFinding,
  type SuspectPolicy,
} from "@ghostrelay/timemachine";
import { Badge, Button, Card, ErrorText, Field, Notice, Select } from "@/components/ui";
import type { InterpretationReport } from "@/lib/timemachine/assistant";
import { toStored } from "@/lib/timemachine/assistant";
import type { TimeMachineApp } from "@/lib/timemachine/runtime";
import { twinOverrides, type TwinLensView } from "@/lib/timemachine/twin-lens";
import { Simulated } from "./common";

type Ok = Extract<ScenarioResult<TwinLensView>, { ok: true }>;

const KINDS = [
  ["fail", "Fail an entity"],
  ["restore", "Restore an entity"],
  ["cut", "Cut a link"],
  ["add", "Add a backup link"],
  ["crit", "Change criticality"],
  ["decide", "Alternative approval decision"],
] as const;
type Kind = (typeof KINDS)[number][0];

export function Scenarios({
  app,
  base,
  baseLabel,
  suspect,
  onSave,
  onFindings,
  onSession,
}: {
  app: TimeMachineApp;
  base: Cut;
  baseLabel: string;
  suspect: SuspectPolicy;
  onSave: (d: ScenarioDefinition) => void;
  onFindings: (f: StoredFinding[]) => void;
  onSession: (mode: "scenario", cut: Cut, hash: string | null) => void;
}) {
  const { view, clock } = useMemo(() => app.twinAt(base, suspect), [app, base, suspect]);
  const at = clock + 60_000;
  const entities = useMemo(
    () => [...view.model.entities.values()].sort((a, b) => (a.tag < b.tag ? -1 : 1)),
    [view],
  );
  const [kind, setKind] = useState<Kind>("fail");
  const [entity, setEntity] = useState("");
  const [edge, setEdge] = useState(0);
  const [backup, setBackup] = useState("");
  const [crit, setCrit] = useState("critical");
  const [trigger, setTrigger] = useState("");
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [name, setName] = useState("What if");
  const [result, setResult] = useState<ScenarioResult<TwinLensView> | null>(null);
  const [interp, setInterp] = useState<InterpretationReport | null>(null);
  const [alts, setAlts] = useState<{
    defs: ScenarioDefinition[];
    comparison: AlternativesComparison;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ent = entity || entities[0]?.id || "";
  const add = () => {
    const e = view.model.edges[edge];
    let o: Override | null = null;
    if (kind === "fail") o = twinOverrides.failEntity(view, ent, at);
    else if (kind === "restore") o = twinOverrides.restoreEntity(view, ent, at);
    else if (kind === "cut" && e) o = twinOverrides.cutLink(view, e.src, e.rel, e.dst, at);
    else if (kind === "add") o = twinOverrides.addLink(view, backup || ent, "backs_up", ent, at);
    else if (kind === "crit")
      o = twinOverrides.setCriticality(
        view,
        ent,
        crit as "low" | "medium" | "high" | "critical",
        at,
      );
    else if (kind === "decide") {
      const t = trigger || view.pendingTriggers[0];
      if (t) o = twinOverrides.decideTrigger(t, decision, "Hypothetical decision", at);
    }
    if (o) setOverrides((x) => [...x, o]);
    else setError("Nothing to add for this choice at this cut.");
  };

  const def = (): ScenarioDefinition => ({
    id: `sc-${String(overridesHash(overrides)).slice(0, 12)}`,
    name,
    base,
    suspect,
    overrides,
  });

  const run = (d: ScenarioDefinition = def()) => {
    setError(null);
    setInterp(null);
    try {
      setResult(app.runScenario(d));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const ok: Ok | null = result?.ok ? result : null;
  const interpret = () => {
    if (!ok) return;
    setBusy(true);
    app
      .interpret(ok)
      .then(setInterp, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <Card title="Scenarios and recovery alternatives" actions={<Simulated />}>
      <div className="flex flex-col gap-4 text-sm" data-testid="tm-scenarios">
        <Notice>
          A scenario branches from {baseLabel} on an isolated in-memory copy. It changes no record,
          writes no event and runs no workflow. Authorization of the hypothetical changes is
          assumed. Results are SIMULATED.
        </Notice>

        <div className="flex flex-wrap items-end gap-2">
          <Select
            label="Condition"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
            data-testid="tm-sc-kind"
          >
            {KINDS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
          {kind !== "cut" && kind !== "decide" && (
            <Select
              label="Entity"
              value={ent}
              onChange={(e) => setEntity(e.target.value)}
              data-testid="tm-sc-entity"
            >
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.tag} {e.name}
                </option>
              ))}
            </Select>
          )}
          {kind === "add" && (
            <Select
              label="Backup entity"
              value={backup}
              onChange={(e) => setBackup(e.target.value)}
            >
              <option value="">(choose)</option>
              {entities
                .filter((e) => e.id !== ent)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.tag} {e.name}
                  </option>
                ))}
            </Select>
          )}
          {kind === "cut" && (
            <Select label="Link" value={edge} onChange={(e) => setEdge(Number(e.target.value))}>
              {view.model.edges.map((e, i) => (
                <option key={e.id} value={i}>
                  {e.src} {e.rel} {e.dst}
                </option>
              ))}
            </Select>
          )}
          {kind === "crit" && (
            <Select label="Criticality" value={crit} onChange={(e) => setCrit(e.target.value)}>
              {["low", "medium", "high", "critical"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          )}
          {kind === "decide" && (
            <>
              <Select label="Trigger" value={trigger} onChange={(e) => setTrigger(e.target.value)}>
                {view.pendingTriggers.length === 0 && (
                  <option value="">none awaiting a decision</option>
                )}
                {view.pendingTriggers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <Select
                label="Decision"
                value={decision}
                onChange={(e) => setDecision(e.target.value as "approve" | "reject")}
              >
                <option value="approve">approve</option>
                <option value="reject">reject</option>
              </Select>
            </>
          )}
          <Button variant="secondary" onClick={add} data-testid="tm-sc-add">
            Add condition
          </Button>
        </div>

        <ol className="list-decimal pl-5 text-xs" data-testid="tm-sc-list">
          {overrides.map((o, i) => (
            <li key={`${o.label}-${String(i)}`}>
              {o.label}{" "}
              <button
                type="button"
                className="text-bad underline"
                onClick={() => setOverrides((x) => x.filter((_, j) => j !== i))}
              >
                remove
              </button>
            </li>
          ))}
          {overrides.length === 0 && (
            <li className="list-none text-muted">
              No conditions yet. Running now shows the unchanged branch.
            </li>
          )}
        </ol>

        <div className="flex flex-wrap items-end gap-2">
          <Field
            label="Scenario name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
          />
          <Button onClick={() => run()} data-testid="tm-sc-run">
            Run scenario
          </Button>
          <Button variant="secondary" onClick={() => onSave(def())}>
            Save to investigation
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setAlts(app.alternatives(base, suspect));
            }}
            data-testid="tm-sc-alts"
          >
            Generate recovery alternatives
          </Button>
        </div>
        <ErrorText message={error} />

        {result && !result.ok && (
          <ul role="alert" className="text-xs text-bad">
            {result.errors.map((e) => (
              <li key={e.index}>
                {e.label}: {e.reason}
              </li>
            ))}
          </ul>
        )}

        {ok?.lens && (
          <section
            className="flex flex-col gap-2 rounded border border-warn/60 p-3"
            data-testid="tm-sc-result"
            aria-label="Scenario result"
          >
            <p className="flex flex-wrap items-center gap-2 font-medium">
              <Simulated /> {ok.name}
              <span className="text-xs font-normal text-muted">
                outcome <span className="font-mono">{ok.outcomeHash.slice(0, 12)}</span>
              </span>
            </p>
            <table className="text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th className="pr-4">Metric</th>
                  <th className="pr-4">Before</th>
                  <th className="pr-4">After</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(ok.lens.resultMetrics).map((k) => (
                  <tr key={k} className={(ok.lens?.deltas[k] ?? 0) === 0 ? "" : "font-medium"}>
                    <td className="pr-4">{k}</td>
                    <td className="pr-4">{ok.lens?.baseMetrics[k]}</td>
                    <td className="pr-4">{ok.lens?.resultMetrics[k]}</td>
                    <td>
                      {(ok.lens?.deltas[k] ?? 0) > 0
                        ? `+${String(ok.lens?.deltas[k])}`
                        : ok.lens?.deltas[k]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs">
              Down after:{" "}
              {ok.lens.result.down
                .map((id) => ok.lens?.result.model.entities.get(id)?.tag ?? id)
                .join(", ") || "none"}
              . Rule: {ok.lens.result.limits[0]}
            </p>
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Assumptions and required roles</summary>
              <ul className="mt-1 list-disc pl-5">
                {ok.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
                {ok.requiredRoles.map((r) => (
                  <li key={r.label}>
                    {r.label}: a real author needs {r.roles.join(" or ")}.
                  </li>
                ))}
              </ul>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={interpret}
                disabled={busy}
                data-testid="tm-sc-interpret"
              >
                Interpret with GhostMind
              </Button>
              <Button
                variant="secondary"
                onClick={() => onSession("scenario", base, ok.overridesHash)}
              >
                Record session in ledger
              </Button>
            </div>
          </section>
        )}

        {interp && (
          <section
            className="flex flex-col gap-2 rounded border border-border p-3"
            data-testid="tm-sc-interp"
          >
            <p className="flex flex-wrap items-center gap-2 font-medium">
              <Simulated>{interp.label}</Simulated>
              <Badge>
                {interp.origin === "model"
                  ? `model: ${interp.provider ?? ""}`
                  : "rule-based, no model"}
              </Badge>
            </p>
            {interp.modelNote && <p className="text-xs text-muted">{interp.modelNote}</p>}
            <ul className="flex flex-col gap-1 text-xs">
              {interp.findings.map((f) => (
                <li key={f.statement}>
                  [{f.kind}
                  {f.confidence ? `, ${f.confidence}` : ""}] {f.statement}{" "}
                  <span className="text-muted">({f.refs.join(", ")})</span>
                </li>
              ))}
            </ul>
            {interp.rejected.length > 0 && (
              <p className="text-xs text-warn">
                {interp.rejected.length} claim(s) rejected:{" "}
                {interp.rejected.map((r) => r.reason).join("; ")}
              </p>
            )}
            <Button
              variant="secondary"
              onClick={() => onFindings(toStored(interp, base, Date.now()))}
            >
              Save findings to investigation (labeled simulated)
            </Button>
          </section>
        )}

        {alts && (
          <section className="flex flex-col gap-2" data-testid="tm-alts">
            <p className="flex items-center gap-2 font-medium">
              Recovery alternatives <Simulated />
            </p>
            <p className="text-xs text-muted">{alts.comparison.rankingRule}</p>
            <table className="text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th className="pr-3">Rank</th>
                  <th className="pr-3">Alternative</th>
                  <th className="pr-3">Down</th>
                  <th className="pr-3">Critical down</th>
                  <th className="pr-3">Score</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {alts.comparison.rows.map((r) => (
                  <tr
                    key={r.definitionId}
                    className="border-t border-border"
                    data-testid="tm-alt-row"
                  >
                    <td className="pr-3">{r.rank ?? "-"}</td>
                    <td className="pr-3">{r.name}</td>
                    <td className="pr-3">{r.metrics?.["down"] ?? "-"}</td>
                    <td className="pr-3">{r.metrics?.["criticalDown"] ?? "-"}</td>
                    <td className="pr-3">{r.score ?? "-"}</td>
                    <td>
                      <button
                        type="button"
                        className="text-accent-fg underline"
                        onClick={() => {
                          const d = alts.defs.find((x) => x.id === r.definitionId);
                          if (d) {
                            setOverrides([...d.overrides]);
                            setName(d.name);
                            run(d);
                          }
                        }}
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted">
              Ranking is advisory. Turning an alternative into real work orders goes through
              FieldOps and its human approval gate; nothing here creates one.
            </p>
          </section>
        )}
      </div>
    </Card>
  );
}
