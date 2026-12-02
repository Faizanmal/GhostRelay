/**
 * Glue used by the composition root (the web app) to connect the Knowledge Hub to other modules without those
 * modules importing each other (architecture invariant 9). Pure functions over plain data.
 */
import type { Hit } from "./schema";
import type { OfflineHit } from "./offline";

/** A passage in the shape GhostMind's `DataPort.knowledge` expects (structurally typed, no import). */
export interface Passage {
  chunkId: string;
  documentId: string;
  title: string;
  heading: string;
  version: number;
  docType: string;
  text: string;
  origin: "hub" | "offline";
  verification: "verified" | "unverified";
}

export function passageFromHit(h: Hit): Passage {
  return {
    chunkId: h.chunk_id,
    documentId: h.document_id,
    title: h.document_title,
    heading: h.heading,
    version: h.version,
    docType: h.doc_type,
    text: h.text,
    origin: "hub",
    verification: "unverified",
  };
}

export function passageFromOffline(h: OfflineHit): Passage {
  return {
    chunkId: h.chunk.id,
    documentId: h.chunk.documentId,
    title: h.chunk.title,
    heading: h.chunk.heading,
    version: h.chunk.version,
    docType: h.chunk.docType,
    text: h.chunk.text,
    origin: "offline",
    verification: "verified",
  };
}

/** Search query for "related knowledge" next to a FieldOps record or an incident under investigation. */
export function relatedQuery(record: {
  title?: string | null;
  kind?: string | null;
  assetName?: string | null;
  notes?: readonly string[];
}): string {
  return [record.assetName, record.kind, record.title, ...(record.notes ?? []).slice(-2)]
    .filter((s): s is string => !!s && s.trim().length > 0)
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

/**
 * Index text for a FieldOps incident (`source_ref = incident:<id>`), so closed incidents become searchable
 * history. Returns null when there is nothing to index.
 */
export function incidentSourceText(i: {
  id: string;
  title: string;
  severity: number;
  state: string;
  assetName?: string | null;
  notes: readonly { text: string }[];
}): { title: string; text: string; sourceRef: string } | null {
  if (!i.title.trim()) return null;
  const lines = [
    `# Incident ${i.id}: ${i.title}`,
    "",
    `Severity: SEV${String(i.severity)}. State: ${i.state}.${i.assetName ? ` Asset: ${i.assetName}.` : ""}`,
    "",
    "## Notes",
    "",
    ...i.notes.map((n) => n.text.trim()).filter(Boolean),
  ];
  return {
    title: `Incident ${i.title}`.slice(0, 300),
    text: lines.join("\n"),
    sourceRef: `incident:${i.id}`,
  };
}
