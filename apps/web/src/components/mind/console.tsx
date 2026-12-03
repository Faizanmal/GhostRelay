"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ACTION_KINDS,
  AGENT_INFO,
  AGENTS,
  DEFAULT_BUDGET,
  PROVIDER_KINDS,
  checkProviderUrl,
  currentPolicy,
  policyBlocks,
  requestRun,
  setPolicy,
  type ActionKind,
  type ProviderConfig,
} from "@ghostrelay/mind";
import { Badge, Button, Card, ErrorText, Field, Notice, Select } from "@/components/ui";
import { AGENT_ACTOR, PROVIDER_PRESETS, type MindApp } from "@/lib/mind/runtime";
import { RunDetail } from "./run";

function useVersion(app: MindApp): number {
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

function Settings({ app, isManager }: { app: MindApp; isManager: boolean }) {
  const [providers, setProviders] = useState<ProviderConfig[]>(app.settings.providers);
  const [error, setError] = useState<string | null>(null);
  const { policy, by } = currentPolicy(app.field.kernel);
  const [allowCloud, setAllowCloud] = useState(policy.allowCloud);
  const [actions, setActions] = useState<ActionKind[]>(policy.allowedActions);
  const [distinct, setDistinct] = useState(policy.requireDistinctApprover);
  const add = (preset: string) => {
    const p = PROVIDER_PRESETS[preset];
    if (p) setProviders([...providers, { ...p, id: `${preset}-${String(providers.length + 1)}` }]);
  };
  const edit = (i: number, patch: Partial<ProviderConfig>) =>
    setProviders(providers.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const save = () => {
    app.updateSettings({ providers });
  };
  const savePolicy = async () => {
    setError(null);
    try {
      await setPolicy(
        app.field.kernel,
        { ...policy, allowCloud, allowedActions: actions, requireDistinctApprover: distinct },
        `set by ${app.field.meta.actor}`,
      );
      app.sync();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Model providers on this device">
        <p className="mb-2 text-xs text-muted">
          Tried in order. Settings and API keys stay in this browser (never synced or written to the
          ledger). Local models need CORS enabled for this origin: <code>OLLAMA_ORIGINS</code> for
          Ollama, <code>--allowed-origins</code> for vLLM.
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          {Object.entries(PROVIDER_PRESETS).map(([k, p]) => (
            <Button
              key={k}
              variant="secondary"
              onClick={() => add(k)}
              data-testid={`add-provider-${k}`}
            >
              + {p.label}
            </Button>
          ))}
        </div>
        <ul className="flex flex-col gap-3">
          {providers.map((p, i) => {
            const urlProblem = checkProviderUrl(p.kind, p.baseUrl);
            const blocked = policyBlocks(
              { id: p.id, kind: p.kind, api: p.api, model: p.model, host: "" },
              policy,
            );
            return (
              <li
                key={p.id}
                className="flex flex-col gap-2 rounded border border-border p-2"
                data-testid="provider-row"
              >
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{p.label}</span>
                  <Badge tone={p.kind === "cloud" ? "pending" : "trusted"}>{p.kind}</Badge>
                  {blocked && <Badge tone="denied">blocked by policy</Badge>}
                  <Button
                    variant="danger"
                    className="ml-auto"
                    onClick={() => setProviders(providers.filter((_, j) => j !== i))}
                  >
                    Remove
                  </Button>
                </div>
                <Select
                  label="Locality"
                  value={p.kind}
                  onChange={(e) => edit(i, { kind: e.target.value as ProviderConfig["kind"] })}
                >
                  {PROVIDER_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </Select>
                <Field
                  label="Base URL"
                  value={p.baseUrl}
                  onChange={(e) => edit(i, { baseUrl: e.target.value })}
                  hint={urlProblem ?? undefined}
                  data-testid="provider-url"
                />
                <Field
                  label="Model"
                  value={p.model}
                  onChange={(e) => edit(i, { model: e.target.value })}
                  data-testid="provider-model"
                />
                <Field
                  label="API key (optional)"
                  type="password"
                  autoComplete="off"
                  value={p.apiKey ?? ""}
                  onChange={(e) =>
                    edit(i, e.target.value ? { apiKey: e.target.value } : { apiKey: undefined })
                  }
                />
              </li>
            );
          })}
        </ul>
        <div className="mt-3">
          <Button onClick={save} data-testid="save-providers">
            Save providers
          </Button>
        </div>
      </Card>
      <Card title="Workspace policy (signed)">
        <p className="mb-2 text-xs text-muted">
          Last set by {by ?? "nobody (defaults)"}. Changing it records a signed event. Only owners
          and admins can.
        </p>
        <label className="mb-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={allowCloud}
            disabled={!isManager}
            onChange={(e) => setAllowCloud(e.target.checked)}
            data-testid="policy-cloud"
          />
          Allow sending investigation data to cloud providers (data leaves this network)
        </label>
        <label className="mb-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={distinct}
            disabled={!isManager}
            onChange={(e) => setDistinct(e.target.checked)}
          />
          Approver must be someone other than the requester
        </label>
        <fieldset className="mb-3 flex flex-col gap-1 text-sm">
          <legend className="text-xs text-muted">
            Actions agents may propose (every one still needs approval)
          </legend>
          {ACTION_KINDS.map((a) => (
            <label key={a} className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!isManager}
                checked={actions.includes(a)}
                onChange={(e) =>
                  setActions(e.target.checked ? [...actions, a] : actions.filter((x) => x !== a))
                }
              />
              {a}
            </label>
          ))}
        </fieldset>
        {isManager ? (
          <Button onClick={() => void savePolicy()} data-testid="save-policy">
            Sign and save policy
          </Button>
        ) : (
          <Notice>Read-only: you are not an owner or admin.</Notice>
        )}
        <ErrorText message={error} />
      </Card>
    </div>
  );
}

function NewRun({ app, onStarted }: { app: MindApp; onStarted: (id: string) => void }) {
  const k = app.field.kernel;
  const assets = k.rows("rm_assets").filter((a) => a["retired"] !== true);
  const [assetId, setAssetId] = useState<string>(assets[0]?.id ?? "");
  const incidents = k.rows("rm_incidents").filter((i) => !assetId || i["assetId"] === assetId);
  const [incidentId, setIncidentId] = useState<string>("");
  const [question, setQuestion] = useState(
    "What is happening to this equipment, and how do we recover safely?",
  );
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const id = await requestRun(k, {
        question,
        assetId: assetId || null,
        incidentId: incidentId || null,
        budget: DEFAULT_BUDGET,
      });
      app.sync();
      onStarted(id);
      void app.tick();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Card title="Investigate equipment">
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        <Select
          label="Asset"
          value={assetId}
          onChange={(e) => setAssetId(e.target.value)}
          data-testid="mind-asset"
        >
          <option value="">(any asset with open alerts)</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {String(a["name"])}
            </option>
          ))}
        </Select>
        <Select
          label="Incident (optional)"
          value={incidentId}
          onChange={(e) => setIncidentId(e.target.value)}
        >
          <option value="">none</option>
          {incidents.map((i) => (
            <option key={i.id} value={i.id}>
              {String(i["title"])}
            </option>
          ))}
        </Select>
        <Field
          label="Question"
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
          data-testid="mind-question"
        />
        <p className="text-xs text-muted">
          Budget: {DEFAULT_BUDGET.maxModelCalls} model calls, {DEFAULT_BUDGET.maxTokens} tokens,{" "}
          {DEFAULT_BUDGET.maxToolCalls} tool calls, {DEFAULT_BUDGET.maxElapsedMs / 1000} s (capped
          by policy).
        </p>
        <div>
          <Button type="submit" data-testid="mind-start">
            Start investigation
          </Button>
        </div>
        <ErrorText message={error} />
      </form>
    </Card>
  );
}

export function MindConsole({ app }: { app: MindApp }) {
  useVersion(app);
  const k = app.field.kernel;
  const [tab, setTab] = useState<"runs" | "settings">("runs");
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const myRoles = k.memberRoles(app.field.signer.deviceId, app.field.meta.actor);
  const isManager = myRoles.has("owner") || myRoles.has("admin");
  const ready = app.mind.ready();
  const agentRoles = [...k.memberRoles(app.agentSigner.deviceId, AGENT_ACTOR)];
  const runs = [...app.mind.runs().values()]
    .filter((r) => r.requested)
    .sort((a, b) => (b.requested?.wall ?? 0) - (a.requested?.wall ?? 0));
  const run = runs.find((r) => r.runId === selected) ?? runs[0];
  const { policy } = currentPolicy(k);
  const usable = app.providers().filter((p) => !policyBlocks(p.info, policy));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="mind-status">
        <Badge tone={ready.ok ? "accepted" : "pending"}>
          {ready.ok ? "GhostMind agent admitted" : "GhostMind not enabled"}
        </Badge>
        <span className="text-xs text-muted">
          agent key {app.agentSigner.deviceId.slice(0, 10)}… roles [
          {agentRoles.join(", ") || "none"}]
        </span>
        {usable.length === 0 ? (
          <Badge tone="denied">DEGRADED: no inference (rule-based agents only)</Badge>
        ) : (
          <Badge tone="trusted">
            {usable.map((p) => `${p.info.id} (${p.info.kind})`).join(", ")}
          </Badge>
        )}
        <span className="text-xs text-muted">
          Agents: {AGENTS.map((a) => AGENT_INFO[a].title).join(" → ")}
        </span>
        <nav className="ml-auto flex gap-2">
          <Button variant={tab === "runs" ? "primary" : "secondary"} onClick={() => setTab("runs")}>
            Runs
          </Button>
          <Button
            variant={tab === "settings" ? "primary" : "secondary"}
            onClick={() => setTab("settings")}
            data-testid="mind-settings-tab"
          >
            Settings
          </Button>
        </nav>
      </div>
      {!ready.ok && (
        <Notice>
          {ready.reason}.{" "}
          {isManager ? (
            <Button
              data-testid="mind-enable"
              onClick={() => {
                setError(null);
                app.enable().catch((e: unknown) => setError((e as Error).message));
              }}
            >
              Enable GhostMind on this device
            </Button>
          ) : (
            "An owner or admin must enable it."
          )}
        </Notice>
      )}
      <ErrorText message={error ?? app.lastError} />
      {tab === "settings" ? (
        <Settings app={app} isManager={isManager} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
          <div className="flex flex-col gap-4">
            <NewRun app={app} onStarted={setSelected} />
            <Card title={`Runs (${String(runs.length)})`}>
              <ul className="flex flex-col divide-y divide-border text-sm" data-testid="mind-runs">
                {runs.map((r) => (
                  <li key={r.runId}>
                    <button
                      type="button"
                      className={`w-full py-2 text-left hover:text-accent-fg ${r.runId === run?.runId ? "text-accent-fg" : ""}`}
                      onClick={() => setSelected(r.runId)}
                    >
                      <div className="truncate">{r.requested?.request.question}</div>
                      <div className="text-xs text-muted">
                        {r.status} · {r.requested?.by} · {r.runId}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          {run ? <RunDetail app={app} run={run} /> : <Notice>No runs yet.</Notice>}
        </div>
      )}
    </div>
  );
}
