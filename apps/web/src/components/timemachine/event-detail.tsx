"use client";
import Link from "next/link";
import { useMemo } from "react";
import { verifyIntegrity } from "@ghostrelay/kernel/core";
import {
  CausalGraph,
  timesOf,
  type PreparedEvent,
  type PreparedLedger,
} from "@ghostrelay/timemachine";
import { Badge, Button, Card } from "@/components/ui";
import { FlagBadges, iso, moduleLink, short } from "./common";

function TimeRow({ name, value, note }: { name: string; value: string; note: string }) {
  return (
    <tr className="border-t border-border">
      <th scope="row" className="py-1 pr-3 text-left font-normal text-muted">
        {name}
      </th>
      <td className="py-1 pr-3 font-mono">{value}</td>
      <td className="py-1 text-xs text-muted">{note}</td>
    </tr>
  );
}

/** One event with the four time axes, signature check, linked records and its causal neighbors. */
export function EventDetail({
  ws,
  ledger,
  event,
  pinned,
  onPin,
  onSelect,
  onCausalCut,
}: {
  ws: string;
  ledger: PreparedLedger;
  event: PreparedEvent;
  pinned: boolean;
  onPin: () => void;
  onSelect: (id: string) => void;
  onCausalCut: (id: string) => void;
}) {
  const h = event.event.header;
  const t = timesOf(ledger, event);
  // Re-verified now (hash, payload digest, Ed25519 signature), not trusted from ingest time.
  const problem = useMemo(() => verifyIntegrity(event.event), [event]);
  const graph = useMemo(() => new CausalGraph(ledger), [ledger]);
  const nb = graph.neighbors(event.id);
  const concurrentCount = useMemo(() => graph.concurrentWith(event.id).length, [graph, event]);
  const link = moduleLink(ws, h.type);
  return (
    <Card
      title="Selected event"
      actions={
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onPin} data-testid="tm-pin">
            {pinned ? "Unpin" : "Pin to investigation"}
          </Button>
          <Button
            variant="secondary"
            onClick={() => onCausalCut(event.id)}
            data-testid="tm-causal-cut"
          >
            View causal past
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="tm-event-detail">
        <p>
          <span className="font-medium">{h.type}</span> on {h.agg.type}:{h.agg.id} by {h.actor}{" "}
          <Badge tone={event.status === "VALID" ? "accepted" : "denied"}>{event.status}</Badge>{" "}
          <FlagBadges flags={t.flags} />
        </p>
        <table className="w-full text-sm" aria-label="Time axes">
          <tbody>
            <TimeRow
              name="Occurrence"
              value={iso(t.occurredAt)}
              note={`claim, from ${t.occurredSource}`}
            />
            <TimeRow
              name="Observation"
              value={iso(t.observedAt)}
              note="authoring device clock (advisory)"
            />
            <TimeRow
              name="Causal order"
              value={`lamport ${String(t.lamport)}, position ${String(t.linIndex)}`}
              note="trusted"
            />
            <TimeRow
              name="Receipt"
              value={iso(t.receivedAt)}
              note={
                t.receivedAt === null
                  ? "unknown: held before recording began"
                  : "first held by this node"
              }
            />
          </tbody>
        </table>
        <p data-testid="tm-signature" className={problem ? "text-bad" : "text-ok"}>
          {problem
            ? `Verification failed now: ${problem.problem} (${problem.detail})`
            : "Signature, hash and payload digest verified now."}
        </p>
        <p className="break-all text-xs text-muted">
          id {event.id}
          <br />
          device {h.dev}
        </p>
        <p className="text-xs">
          <Link className="text-accent hover:underline" href={link.href}>
            Open {link.label} record
          </Link>
          {" · "}
          {nb.parents.length} parent(s), {nb.children.length} child(ren), {concurrentCount}{" "}
          concurrent event(s)
        </p>
        <div className="flex flex-wrap gap-1 text-xs">
          {nb.parents.map((p) => (
            <button
              key={p}
              type="button"
              className="rounded border border-border px-1 hover:bg-border/40"
              onClick={() => onSelect(p)}
            >
              parent {short(p)}
            </button>
          ))}
          {nb.children.map((c) => (
            <button
              key={c}
              type="button"
              className="rounded border border-border px-1 hover:bg-border/40"
              onClick={() => onSelect(c)}
            >
              child {short(c)}
            </button>
          ))}
        </div>
        <details>
          <summary className="cursor-pointer text-muted">Payload (signed)</summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded border border-border bg-background p-2 text-xs">
            {JSON.stringify(event.event.payload, null, 2)}
          </pre>
        </details>
      </div>
    </Card>
  );
}
