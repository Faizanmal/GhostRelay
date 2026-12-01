"use client";

import { useEffect, useState } from "react";
import {
  incidentSourceText,
  injectionFlags,
  relatedQuery,
  type Passage,
} from "@ghostrelay/knowledge";
import { Badge, Button, ErrorText } from "@/components/ui";
import { errorMessage } from "@/lib/hub";
import { getLink, hubClient, lookupForLocal, type LookupResult } from "@/lib/knowledge/runtime";
import type { Runtime } from "@/lib/field/runtime";
import { Flags } from "./common";

interface RecordLike {
  type: string;
  id: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Query inputs from the local ledger record. Only plain fields; no document text is involved. */
function queryFor(
  rt: Runtime,
  t: RecordLike,
): { query: string; incident: ReturnType<typeof incidentFor> } {
  const k = rt.kernel;
  const asset = (id: unknown) => str(k.get("rm_assets", str(id))?.["name"]);
  switch (t.type) {
    case "asset": {
      const a = k.get("rm_assets", t.id);
      return {
        query: relatedQuery({ title: str(a?.["name"]), kind: str(a?.["kind"]) }),
        incident: null,
      };
    }
    case "incident": {
      const i = k.get("rm_incidents", t.id);
      const notes = Array.isArray(i?.["notes"])
        ? (i["notes"] as { text?: unknown }[]).map((n) => str(n.text))
        : [];
      return {
        query: relatedQuery({ title: str(i?.["title"]), assetName: asset(i?.["assetId"]), notes }),
        incident: incidentFor(rt, t.id),
      };
    }
    case "task":
    case "workorder":
    case "inspection": {
      const table =
        t.type === "task"
          ? "rm_tasks"
          : t.type === "workorder"
            ? "fo_workorders"
            : "rm_inspections";
      const r = k.get(table, t.id);
      return {
        query: relatedQuery({ title: str(r?.["title"]), assetName: asset(r?.["assetId"]) }),
        incident: null,
      };
    }
    default:
      return { query: "", incident: null };
  }
}

function incidentFor(rt: Runtime, id: string) {
  const i = rt.kernel.get("rm_incidents", id);
  if (!i) return null;
  const notes = Array.isArray(i["notes"]) ? (i["notes"] as { text?: unknown }[]) : [];
  return incidentSourceText({
    id,
    title: str(i["title"]),
    severity: Number(i["severity"]) || 3,
    state: str(i["state"]),
    assetName: str(rt.kernel.get("rm_assets", str(i["assetId"]))?.["name"]) || null,
    notes: notes.map((n) => ({ text: str(n.text) })),
  });
}

function PassageRow({ p }: { p: Passage }) {
  return (
    <li
      className="rounded border border-border bg-background/60 p-2 text-sm"
      data-testid="related-passage"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {p.title}
          <span className="text-xs text-muted">
            {" "}
            · v{p.version}
            {p.heading ? ` · ${p.heading}` : ""}
          </span>
        </span>
        <Badge>{p.origin === "offline" ? "on this device" : "hub"}</Badge>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-muted">{p.text.slice(0, 400)}</p>
      <Flags flags={injectionFlags(p.text)} />
    </li>
  );
}

/**
 * Procedures, policies and past incidents related to a FieldOps record. Offline collections are searched first,
 * so this works without the hub. Passages are untrusted text shown for reference only.
 */
export function RelatedKnowledge({ rt, target }: { rt: Runtime; target: RecordLike }) {
  const linked = getLink(rt.meta.ws);
  const { query, incident } = queryFor(rt, target);
  const [result, setResult] = useState<LookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!linked || query.length < 3) return;
    let alive = true;
    void lookupForLocal(rt.meta.ws, { query, limit: 3, source: "auto" }).then(
      (r) => {
        if (alive) setResult(r);
      },
      (e: unknown) => {
        if (alive) setError(errorMessage(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [rt.meta.ws, linked, query]);

  if (!linked)
    return (
      <p className="text-xs text-muted" data-testid="related-unlinked">
        Related knowledge: link this workspace to a Knowledge Hub workspace in the Knowledge section
        to see procedures here.
      </p>
    );

  async function indexIncident() {
    if (!incident || !linked) return;
    setNote(null);
    setError(null);
    try {
      const r = await hubClient(linked).upsertSource({
        title: incident.title,
        doc_type: "incident",
        collection: "incidents",
        classification: "general",
        resource_id: null,
        tags: [],
        filename: `${incident.sourceRef.replace(":", "-")}.md`,
        media_type: "text/markdown",
        content_text: incident.text,
        source_ref: incident.sourceRef,
      });
      setNote(
        r.unchanged
          ? "Already indexed with the same content."
          : `Indexed as version ${String(r.version.version)}.`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section
      aria-label="Related knowledge"
      data-testid="related-knowledge"
      className="flex flex-col gap-2"
    >
      <h3 className="text-sm font-medium">Related knowledge</h3>
      {result && result.passages.length === 0 && (
        <p className="text-xs text-muted">{result.note ?? "No related passage was found."}</p>
      )}
      <ul className="flex flex-col gap-2">
        {result?.passages.map((p) => (
          <PassageRow key={p.chunkId} p={p} />
        ))}
      </ul>
      {incident && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void indexIncident()}>
            Add this incident to the Knowledge Hub
          </Button>
          <span className="text-xs text-muted">
            Sends the incident text to the hub so it becomes searchable history.
          </span>
        </div>
      )}
      {note && <p className="text-xs text-ok">{note}</p>}
      <ErrorText message={error} />
    </section>
  );
}
