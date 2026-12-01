"use client";

/** Node configuration form generated from the catalog's field specs. Expressions are edited as JSON. */
import { useState } from "react";
import { CATALOG, type FieldSpec, type GraphNode, type Issue } from "@ghostrelay/flowengine";
import { Button } from "@/components/ui";

const input =
  "min-h-9 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-accent";

function JsonField({
  value,
  onChange,
  label,
  optional,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  label: string;
  optional: boolean;
}) {
  const [text, setText] = useState(() =>
    value === null || value === undefined ? "" : JSON.stringify(value),
  );
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span>{label}</span>
      <textarea
        className={`${input} min-h-16 font-mono text-xs`}
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (!text.trim() && optional) {
            setError(null);
            onChange(null);
            return;
          }
          try {
            onChange(JSON.parse(text) as unknown);
            setError(null);
          } catch (e) {
            setError(`not JSON: ${(e as Error).message}`);
          }
        }}
        aria-invalid={error !== null}
      />
      {error && <span className="text-bad">{error}</span>}
    </label>
  );
}

function Field({
  spec,
  value,
  nullable,
  onChange,
}: {
  spec: FieldSpec;
  value: unknown;
  nullable: boolean;
  onChange: (v: unknown) => void;
}) {
  const label = `${spec.label}${spec.optional ? " (optional)" : ""}`;
  switch (spec.kind) {
    case "text":
      return (
        <label className="flex flex-col gap-1 text-xs">
          <span>{label}</span>
          <input
            className={input}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value === "" && nullable ? null : e.target.value)}
          />
          {spec.help && <span className="text-muted">{spec.help}</span>}
        </label>
      );
    case "template":
      return (
        <label className="flex flex-col gap-1 text-xs">
          <span>{label}</span>
          <textarea
            className={`${input} min-h-14`}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
          />
          <span className="text-muted">
            Placeholders: {"{{trigger.payload.x}}, {{vars.name}}, {{nodes.<id>.field}}"}
          </span>
        </label>
      );
    case "int":
      return (
        <label className="flex flex-col gap-1 text-xs">
          <span>{label}</span>
          <input
            className={input}
            inputMode="numeric"
            value={typeof value === "number" ? String(value) : ""}
            onChange={(e) => {
              const v = e.target.value.trim();
              if (v === "" && spec.optional) onChange(null);
              else if (/^-?\d+$/.test(v)) onChange(Number(v));
            }}
          />
        </label>
      );
    case "select":
      return (
        <label className="flex flex-col gap-1 text-xs">
          <span>{label}</span>
          <select
            className={input}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          >
            {spec.options?.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
      );
    case "multi": {
      const set = new Set(Array.isArray(value) ? (value as string[]) : []);
      return (
        <fieldset className="flex flex-col gap-1 text-xs">
          <legend>{label}</legend>
          <div className="flex gap-3">
            {spec.options?.map((o) => (
              <label key={o} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={set.has(o)}
                  onChange={(e) => {
                    const next = new Set(set);
                    if (e.target.checked) next.add(o);
                    else next.delete(o);
                    onChange([...next]);
                  }}
                />
                {o}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case "ids":
      return (
        <label className="flex flex-col gap-1 text-xs">
          <span>{label} — comma separated</span>
          <input
            className={input}
            value={Array.isArray(value) ? (value as string[]).join(", ") : ""}
            onChange={(e) => {
              const ids = e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
              onChange(ids.length ? ids : null);
            }}
          />
        </label>
      );
    case "expr":
    case "assign":
      return (
        <JsonField
          value={value}
          onChange={onChange}
          label={`${label} — JSON expression`}
          optional={spec.optional === true}
        />
      );
  }
}

export function NodeConfig({
  node,
  issues,
  readOnly,
  onChange,
  onDelete,
}: {
  node: GraphNode;
  issues: Issue[];
  readOnly: boolean;
  onChange: (n: GraphNode) => void;
  onDelete: () => void;
}) {
  const info = CATALOG[node.type];
  const set = (key: string, v: unknown) =>
    onChange({ ...node, config: { ...node.config, [key]: v } });
  return (
    <div className="flex flex-col gap-3" data-testid="node-config">
      <div>
        <p className="text-[11px] uppercase tracking-wide text-muted">{info.label}</p>
        <p className="text-xs text-muted">{info.description}</p>
      </div>
      <fieldset disabled={readOnly} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs">
          <span>Label</span>
          <input
            className={input}
            value={node.label}
            maxLength={80}
            onChange={(e) => onChange({ ...node, label: e.target.value })}
            data-testid="node-label"
          />
        </label>
        {info.fields.map((f) => (
          <Field
            key={`${node.id}:${f.key}`}
            spec={f}
            value={node.config[f.key] ?? null}
            nullable={info.defaults[f.key] === null}
            onChange={(v) => set(f.key, v)}
          />
        ))}
        {info.effect && (
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span>Max attempts</span>
              <input
                className={input}
                inputMode="numeric"
                value={String(node.retry?.maxAttempts ?? 3)}
                onChange={(e) =>
                  /^\d+$/.test(e.target.value) &&
                  onChange({
                    ...node,
                    retry: {
                      maxAttempts: Number(e.target.value),
                      backoffSeconds: node.retry?.backoffSeconds ?? 5,
                    },
                  })
                }
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span>Backoff (s)</span>
              <input
                className={input}
                inputMode="numeric"
                value={String(node.retry?.backoffSeconds ?? 5)}
                onChange={(e) =>
                  /^\d+$/.test(e.target.value) &&
                  onChange({
                    ...node,
                    retry: {
                      maxAttempts: node.retry?.maxAttempts ?? 3,
                      backoffSeconds: Number(e.target.value),
                    },
                  })
                }
              />
            </label>
          </div>
        )}
        <Button variant="danger" type="button" onClick={onDelete}>
          Delete node
        </Button>
      </fieldset>
      {issues.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs" aria-label="Node issues">
          {issues.map((i, k) => (
            <li key={k} className={i.severity === "error" ? "text-bad" : "text-warn"}>
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
