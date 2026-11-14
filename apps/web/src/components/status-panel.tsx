"use client";

import { ReadinessResponseSchema, type ReadinessResponse } from "@ghostrelay/domain";
import { useEffect, useState } from "react";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ok"; data: ReadinessResponse };

const STATE_COLOR: Record<string, string> = {
  up: "text-ok",
  degraded: "text-warn",
  down: "text-bad",
  disabled: "text-muted",
};

export function StatusPanel() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/ready", { cache: "no-store" });
        const parsed = ReadinessResponseSchema.safeParse(await response.json());
        if (cancelled) return;
        setState(
          parsed.success
            ? { kind: "ok", data: parsed.data }
            : { kind: "error", message: "Unexpected readiness response shape" },
        );
      } catch {
        if (!cancelled) setState({ kind: "error", message: "Web service unreachable" });
      }
    }
    void load();
    const timer = setInterval(() => void load(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <section
      aria-labelledby="status-heading"
      className="rounded-lg border border-border bg-panel p-5"
    >
      <h2 id="status-heading" className="mb-3 text-lg font-medium">
        System status
      </h2>
      {state.kind === "loading" && <p className="text-muted">Checking…</p>}
      {state.kind === "error" && (
        <p role="alert" className="text-bad">
          {state.message}
        </p>
      )}
      {state.kind === "ok" && (
        <div className="flex flex-col gap-3">
          <p>
            <span className="text-muted">Web:</span>{" "}
            <strong data-testid="web-status">{state.data.status}</strong>{" "}
            <span className="text-muted">
              ({state.data.service} {state.data.version}, profile {state.data.profile})
            </span>
          </p>
          <ul className="flex flex-col gap-2">
            {state.data.dependencies.map((dependency) => (
              <li key={dependency.name} className="flex items-baseline justify-between gap-4">
                <span>{dependency.name}</span>
                <span className={STATE_COLOR[dependency.state] ?? "text-muted"}>
                  {dependency.state}
                  <span className="ml-2 rounded border border-border px-1.5 text-xs text-muted">
                    {dependency.capability}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
