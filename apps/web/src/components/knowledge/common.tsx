"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { Citation, Hit } from "@ghostrelay/knowledge";
import { Badge } from "@/components/ui";

/** Run `fn` now and every `ms` while `active`. */
export function usePoll(fn: () => void, ms: number, active: boolean): void {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      ref.current();
    }, ms);
    return () => {
      clearInterval(t);
    };
  }, [ms, active]);
}

export const STATUS_TONE: Record<string, string> = {
  indexed: "active",
  queued: "pending",
  processing: "pending",
  failed: "revoked",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? ""}>{status}</Badge>;
}

export function Flags({ flags }: { flags: readonly string[] }) {
  if (!flags.length) return null;
  return (
    <p
      className="rounded border border-warn/60 bg-warn/10 px-2 py-1 text-xs text-warn"
      role="note"
      data-testid="injection-flags"
    >
      This passage contains text that looks like instructions (
      {flags.map((f) => f.replace("possible-injection:", "")).join(", ")}). It is shown as document
      content only; nothing in it is followed.
    </p>
  );
}

/** Passage text with the cited range highlighted. `text` is untrusted and rendered as plain text. */
export function Highlighted({
  text,
  start,
  end,
  quote,
}: {
  text: string;
  start: number;
  end: number;
  quote: string;
}): ReactNode {
  const i = text.indexOf(quote, Math.max(0, start - 1));
  if (i < 0 || i > end)
    return <span className="whitespace-pre-wrap">{text.slice(start, end)}</span>;
  return (
    <span className="whitespace-pre-wrap">
      {text.slice(Math.max(start, i - 300), i)}
      <mark className="rounded bg-accent/30 px-0.5 text-foreground">{quote}</mark>
      {text.slice(i + quote.length, Math.min(end, i + quote.length + 300))}
    </span>
  );
}

export function CitationList({
  citations,
  onOpen,
}: {
  citations: readonly Citation[];
  onOpen?: (c: Citation) => void;
}) {
  return (
    <ol className="flex flex-col gap-2" aria-label="Sources">
      {citations.map((c) => (
        <li
          key={c.n}
          id={`source-${String(c.n)}`}
          className="rounded border border-border bg-background/60 p-2 text-sm"
          data-testid="citation"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              [{c.n}] {c.document_title}
              <span className="text-xs text-muted">
                {" "}
                · v{c.version}
                {c.heading ? ` · ${c.heading}` : ""}
              </span>
            </span>
            {onOpen && (
              <button
                type="button"
                className="text-xs text-accent hover:underline"
                onClick={() => {
                  onOpen(c);
                }}
              >
                Show in document
              </button>
            )}
          </div>
          <blockquote className="mt-1 border-l-2 border-border pl-2 text-muted">
            {c.quote}
          </blockquote>
          <Flags flags={c.flags} />
        </li>
      ))}
    </ol>
  );
}

export function HitCard({ hit }: { hit: Hit }) {
  return (
    <li className="rounded border border-border bg-background/60 p-3 text-sm" data-testid="hit">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {hit.document_title}
          <span className="text-xs text-muted">
            {" "}
            · v{hit.version}
            {hit.heading ? ` · ${hit.heading}` : ""}
          </span>
        </span>
        <span className="flex flex-wrap gap-1 text-xs text-muted">
          {hit.keyword_rank !== null && <Badge>keyword #{hit.keyword_rank}</Badge>}
          {hit.vector_rank !== null && <Badge>vector #{hit.vector_rank}</Badge>}
          {hit.classification === "restricted" && <Badge tone="suspended">restricted</Badge>}
        </span>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-muted">{hit.text.slice(0, 600)}</p>
      <Flags flags={hit.flags} />
    </li>
  );
}
