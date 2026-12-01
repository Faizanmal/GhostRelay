"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { CATALOG, type Locality, type NodeType, type Step } from "@ghostrelay/flowengine";

export interface FlowNodeData extends Record<string, unknown> {
  type: NodeType;
  label: string;
  locality: Locality;
  risk: string;
  idempotency: string;
  errors: number;
  warnings: number;
  step: Pick<Step, "state" | "attempts" | "port" | "deferReason" | "deadReason"> | null;
  current: boolean;
}
export type FlowNode = Node<FlowNodeData, "flow">;

const CATEGORY: Record<string, string> = {
  trigger: "border-sky-400/70 bg-sky-950/60",
  logic: "border-slate-400/60 bg-slate-900",
  action: "border-violet-400/70 bg-violet-950/50",
  human: "border-amber-400/70 bg-amber-950/40",
};
const LOCALITY: Record<Locality, string> = {
  offline: "text-ok border-ok",
  edge: "text-sky-300 border-sky-300",
  cloud: "text-warn border-warn",
};
const STEP: Record<string, string> = {
  completed: "ring-2 ring-ok",
  running: "ring-2 ring-accent animate-pulse",
  failed: "ring-2 ring-warn",
  deferred: "ring-2 ring-warn",
  approval: "ring-2 ring-amber-400 animate-pulse",
  dead: "ring-2 ring-bad",
};

export function FlowNodeView({ data, selected }: NodeProps<FlowNode>) {
  const info = CATALOG[data.type];
  const ports = info.ports;
  return (
    <div
      className={`min-w-44 max-w-56 rounded-md border px-2.5 py-2 text-xs text-foreground shadow ${CATEGORY[info.category] ?? ""} ${selected ? "outline-2 outline-accent" : ""} ${data.step ? (STEP[data.step.state] ?? "") : ""}`}
      data-testid={`flow-node-${data.label}`}
      data-step-state={data.step?.state ?? "none"}
    >
      {info.category !== "trigger" && (
        <Handle type="target" position={Position.Top} className="!h-2 !w-2 !bg-slate-300" />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-wide text-muted">{info.label}</span>
        <span
          className={`rounded border px-1 text-[9px] ${LOCALITY[data.locality]}`}
          title={`Locality: ${data.locality}`}
        >
          {data.locality}
        </span>
      </div>
      <div className="mt-0.5 font-medium">{data.label}</div>
      <div className="mt-1 flex flex-wrap gap-1 text-[9px] text-muted">
        {info.effect && <span title="Risk tier">{data.risk}</span>}
        {info.effect && <span title="Duplicate prevention">· {data.idempotency}</span>}
        {data.errors > 0 && (
          <span className="text-bad">
            · {data.errors} error{data.errors > 1 ? "s" : ""}
          </span>
        )}
        {data.warnings > 0 && (
          <span className="text-warn">
            · {data.warnings} warning{data.warnings > 1 ? "s" : ""}
          </span>
        )}
      </div>
      {data.step && (
        <div className="mt-1 text-[10px]">
          {data.step.state}
          {data.step.attempts > 1 ? ` · attempt ${String(data.step.attempts)}` : ""}
          {data.step.port && data.step.port !== "next" ? ` → ${data.step.port}` : ""}
          {data.step.deferReason ? ` · ${data.step.deferReason}` : ""}
          {data.step.deadReason ? ` · ${data.step.deadReason}` : ""}
        </div>
      )}
      {ports.length > 0 && (
        <div className="mt-2 flex justify-around gap-1">
          {ports.map((p) => (
            <span key={p} className="relative text-[9px] text-muted">
              {ports.length > 1 ? p : ""}
              <Handle
                id={p}
                type="source"
                position={Position.Bottom}
                className="!-bottom-2.5 !h-2 !w-2 !bg-accent"
                style={{ left: "50%" }}
              />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export const nodeTypes = { flow: FlowNodeView };
