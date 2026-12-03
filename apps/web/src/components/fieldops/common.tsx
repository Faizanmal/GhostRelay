"use client";

import { useCallback, useState, type ReactNode } from "react";
import type { CanonicalValue } from "@ghostrelay/kernel/core";
import { execute, formatDay, parseDay, type Command, type Target } from "@ghostrelay/fieldops";
import type { Runtime } from "@/lib/field/runtime";

/** Everything a FieldOps view needs. Views read the local projection directly; `tick` re-renders on change. */
export interface ViewProps {
  rt: Runtime;
  today: number;
  unsynced: ReadonlyMap<string, number>;
  open: (t: Target) => void;
}

export const txt = (v: CanonicalValue | undefined): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";

export const dayText = (v: CanonicalValue | undefined): string =>
  typeof v === "number" ? formatDay(v) : "—";

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    const code = String((e as { code: unknown }).code);
    const msg = String((e as { message: unknown }).message);
    if (code === "AuthzError") return `Not allowed for your role: ${msg}`;
    if (code === "SeparationOfDuties") return `Separation of duties: ${msg}`;
    return msg;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Runs FieldOps commands against the local ledger (works offline) and keeps the last error. */
export function useRunner(rt: Runtime) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (cmd: Command): Promise<string | null> => {
      setError(null);
      setBusy(true);
      try {
        return (await execute(rt.ops, cmd)).id;
      } catch (e) {
        setError(errorMessage(e));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [rt],
  );
  return { run, error, busy, setError };
}

const TONES: Record<string, string> = {
  critical: "border-bad text-bad",
  high: "border-warn text-warn",
  normal: "border-border text-foreground",
  low: "border-border text-muted",
  open: "border-accent text-accent-fg",
  in_progress: "border-accent text-accent-fg",
  on_hold: "border-warn text-warn",
  completed: "border-warn text-warn",
  approved: "border-ok text-ok",
  closed: "border-muted text-muted",
  cancelled: "border-muted text-muted",
  operational: "border-ok text-ok",
  degraded: "border-warn text-warn",
  out_of_service: "border-bad text-bad",
  scheduled: "border-accent text-accent-fg",
  decided: "border-ok text-ok",
  disputed: "border-bad text-bad",
  overdue: "border-bad text-bad",
  due: "border-warn text-warn",
  upcoming: "border-border text-muted",
  done: "border-ok text-ok",
  verified: "border-ok text-ok",
  blocked: "border-bad text-bad",
  assigned: "border-accent text-accent-fg",
  declared: "border-bad text-bad",
  acknowledged: "border-warn text-warn",
  mitigating: "border-warn text-warn",
  resolved: "border-ok text-ok",
  conflict: "border-bad text-bad",
  local: "border-warn text-warn",
};

export function Pill({ value, label }: { value: string; label?: string }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs ${TONES[value] ?? "border-border text-muted"}`}
    >
      {label ?? value.replace(/_/g, " ")}
    </span>
  );
}

/** "Not yet shared": local changes no peer has acknowledged yet. */
export function SyncMark({ count }: { count: number | undefined }) {
  if (!count) return null;
  return (
    <span title="Saved and signed on this device; no peer has confirmed receiving it yet">
      <Pill value="local" label={`${String(count)} not yet shared`} />
    </span>
  );
}

export function ConflictNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded border border-bad/60 bg-bad/5 px-2 py-1 text-xs text-bad" role="note">
      {children}
    </p>
  );
}

export function DayField({
  label,
  name,
  defaultValue,
}: {
  label: string;
  name: string;
  defaultValue?: number | null;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <input
        type="date"
        name={name}
        defaultValue={defaultValue ? formatDay(defaultValue) : ""}
        className="min-h-10 rounded-md border border-border bg-background px-3 py-2 text-foreground"
      />
    </label>
  );
}

export const formDay = (f: FormData, name: string): number | null =>
  parseDay(String(f.get(name) ?? ""));
export const formText = (f: FormData, name: string): string => String(f.get(name) ?? "").trim();

export function RecordLink({
  target,
  label,
  open,
}: {
  target: Target;
  label: string;
  open: (t: Target) => void;
}) {
  return (
    <button
      type="button"
      className="text-left text-accent-fg underline"
      onClick={() => open(target)}
    >
      {label}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-muted">{children}</p>;
}

export const PRIORITY_OPTIONS = ["low", "normal", "high", "critical"] as const;
