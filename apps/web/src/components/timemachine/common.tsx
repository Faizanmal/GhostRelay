"use client";
import type { ReactNode } from "react";
import type { TimeFlags } from "@ghostrelay/timemachine";

export function Simulated({ children }: { children?: ReactNode }) {
  return (
    <span
      data-testid="simulated-label"
      className="inline-block rounded border border-warn px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-warn"
    >
      {children ?? "SIMULATED"}
    </span>
  );
}

export function FlagBadges({ flags }: { flags: TimeFlags }) {
  const items: [boolean, string, string][] = [
    [
      flags.skew,
      "skew",
      "Occurrence claim and observation clock differ by more than the threshold",
    ],
    [flags.late, "late", "Reached this node long after it was recorded"],
    [flags.inversion, "inversion", "Claims to have happened before its own causal parent"],
  ];
  return (
    <span className="inline-flex gap-1">
      {items
        .filter(([on]) => on)
        .map(([, name, why]) => (
          <span
            key={name}
            title={why}
            className="rounded border border-warn px-1 text-[10px] text-warn"
          >
            {name}
          </span>
        ))}
    </span>
  );
}

export const iso = (ms: number | null): string => {
  if (ms === null || !Number.isFinite(ms)) return "unknown";
  const d = new Date(ms);
  return Number.isNaN(d.getTime())
    ? "invalid"
    : d.toISOString().replace("T", " ").replace(".000Z", "Z");
};

export const short = (id: string): string => id.slice(0, 8);

/** The module page that owns an event type, for "open source record" links. */
export function moduleLink(ws: string, type: string): { href: string; label: string } {
  if (type.startsWith("twin.")) return { href: `/twin/${ws}`, label: "TwinForge" };
  if (type.startsWith("flow.")) return { href: `/flows/${ws}`, label: "FlowEngine" };
  if (type.startsWith("mind.")) return { href: `/mind/${ws}`, label: "GhostMind" };
  return { href: `/field/${ws}`, label: "FieldOps" };
}

export function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
