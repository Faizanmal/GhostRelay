/**
 * Incident investigation workspace (requirements R9). A local, exportable collection of what an investigator
 * looked at and concluded. It is working data, not a ledger fact: nothing in it is signed, and assistant
 * findings carry their origin and cut so they cannot be mistaken for evidence.
 */
import { z } from "zod";
import { canonicalJson, sha256Hex, type CanonicalValue } from "@ghostrelay/kernel/core";
import { TimeMachineError } from "./errors";
import { CutSchema, SnapshotSchema, type SnapshotRecord } from "./snapshots";
import type { Cut } from "./cut";
import type { ScenarioDefinition } from "./scenario";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ts = z.number().int().min(0);

const OverrideSchema = z
  .object({
    label: z.string().max(200),
    type: z.string().max(120),
    aggregate: z.object({ type: z.string().max(40), id: z.string().max(128) }).strict(),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

const ScenarioSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(120),
    base: CutSchema,
    suspect: z.enum(["exclude", "include"]).optional(),
    overrides: z.array(OverrideSchema).max(50),
  })
  .strict();

export const FindingOrigin = z.enum(["model", "rule", "human"]);

const FindingSchema = z
  .object({
    id,
    origin: FindingOrigin,
    /** What produced it, e.g. "GhostMind investigator" or "TimeMachine digest (no model)". */
    source: z.string().max(120),
    /** Findings about scenario results are labeled so they cannot pass as facts about what happened. */
    scope: z.enum(["historical", "scenario"]),
    kind: z.enum(["observation", "hypothesis", "recommendation", "uncertainty"]),
    statement: z.string().max(1000),
    refs: z.array(z.string().max(200)).max(20),
    confidence: z.enum(["low", "medium", "high"]).nullable(),
    asOf: CutSchema,
    at: ts,
  })
  .strict();

export const WorkspaceSchema = z
  .object({
    schema: z.literal("ghostrelay.timemachine.workspace/1"),
    id,
    title: z.string().trim().min(1).max(200),
    scope: z
      .object({
        assetIds: z.array(id).max(50),
        incidentId: id.nullable(),
      })
      .strict(),
    createdAt: ts,
    updatedAt: ts,
    cut: CutSchema.nullable(),
    pinned: z.array(z.object({ eventId: hex64, note: z.string().max(500) }).strict()).max(200),
    snapshotIds: z.array(id).max(100),
    scenarios: z.array(ScenarioSchema).max(50),
    notes: z
      .array(
        z
          .object({ id, text: z.string().min(1).max(4000), at: ts, author: z.string().max(80) })
          .strict(),
      )
      .max(500),
    findings: z.array(FindingSchema).max(200),
  })
  .strict();

export type InvestigationWorkspace = z.infer<typeof WorkspaceSchema>;
export type StoredFinding = z.infer<typeof FindingSchema>;

export function newWorkspace(input: {
  id: string;
  title: string;
  at: number;
  assetIds?: string[];
  incidentId?: string | null;
}): InvestigationWorkspace {
  return WorkspaceSchema.parse({
    schema: "ghostrelay.timemachine.workspace/1",
    id: input.id,
    title: input.title,
    scope: { assetIds: input.assetIds ?? [], incidentId: input.incidentId ?? null },
    createdAt: input.at,
    updatedAt: input.at,
    cut: null,
    pinned: [],
    snapshotIds: [],
    scenarios: [],
    notes: [],
    findings: [],
  });
}

function touch(w: InvestigationWorkspace, at: number): InvestigationWorkspace {
  return { ...w, updatedAt: Math.max(w.updatedAt, at) };
}

function validated(w: InvestigationWorkspace): InvestigationWorkspace {
  const r = WorkspaceSchema.safeParse(w);
  if (!r.success)
    throw new TimeMachineError(
      "InvalidWorkspace",
      r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "),
    );
  return r.data;
}

export function setCut(
  w: InvestigationWorkspace,
  cut: Cut | null,
  at: number,
): InvestigationWorkspace {
  return validated(touch({ ...w, cut }, at));
}

export function pinEvent(
  w: InvestigationWorkspace,
  eventId: string,
  note: string,
  at: number,
): InvestigationWorkspace {
  const rest = w.pinned.filter((p) => p.eventId !== eventId);
  return validated(touch({ ...w, pinned: [...rest, { eventId, note }] }, at));
}

export function unpinEvent(
  w: InvestigationWorkspace,
  eventId: string,
  at: number,
): InvestigationWorkspace {
  return validated(touch({ ...w, pinned: w.pinned.filter((p) => p.eventId !== eventId) }, at));
}

export function addNote(
  w: InvestigationWorkspace,
  note: { id: string; text: string; author: string },
  at: number,
): InvestigationWorkspace {
  return validated(touch({ ...w, notes: [...w.notes, { ...note, at }] }, at));
}

export function attachSnapshot(
  w: InvestigationWorkspace,
  snapshotId: string,
  at: number,
): InvestigationWorkspace {
  if (w.snapshotIds.includes(snapshotId)) return w;
  return validated(touch({ ...w, snapshotIds: [...w.snapshotIds, snapshotId] }, at));
}

export function saveScenario(
  w: InvestigationWorkspace,
  s: ScenarioDefinition,
  at: number,
): InvestigationWorkspace {
  const rest = w.scenarios.filter((x) => x.id !== s.id);
  return validated(
    touch(
      { ...w, scenarios: [...rest, s as unknown as InvestigationWorkspace["scenarios"][number]] },
      at,
    ),
  );
}

export function addFindings(
  w: InvestigationWorkspace,
  findings: readonly StoredFinding[],
  at: number,
): InvestigationWorkspace {
  const have = new Set(w.findings.map((f) => f.id));
  const fresh = findings.filter((f) => !have.has(f.id));
  return validated(touch({ ...w, findings: [...w.findings, ...fresh] }, at));
}

export const WORKSPACE_EXPORT_SCHEMA = "ghostrelay.timemachine.workspace-export/1";

export interface WorkspaceExport {
  schema: typeof WORKSPACE_EXPORT_SCHEMA;
  workspace: InvestigationWorkspace;
  snapshots: SnapshotRecord[];
  /** SHA-256 over the canonical form of `workspace` and `snapshots`. */
  digest: string;
}

export function exportWorkspace(
  w: InvestigationWorkspace,
  snapshots: readonly SnapshotRecord[],
): WorkspaceExport {
  const wanted = new Set(w.snapshotIds);
  const included = snapshots.filter((s) => wanted.has(s.id));
  const body = { schema: WORKSPACE_EXPORT_SCHEMA, workspace: w, snapshots: included } as const;
  const digest = sha256Hex(
    new TextEncoder().encode(canonicalJson(body as unknown as CanonicalValue)),
  );
  return { ...body, digest };
}

/** Parse and verify an export. Throws `InvalidWorkspace` on any schema or digest problem. */
export function importWorkspace(raw: unknown): WorkspaceExport {
  const shape = z
    .object({
      schema: z.literal(WORKSPACE_EXPORT_SCHEMA),
      workspace: WorkspaceSchema,
      snapshots: z.array(SnapshotSchema).max(100),
      digest: hex64,
    })
    .strict()
    .safeParse(raw);
  if (!shape.success)
    throw new TimeMachineError(
      "InvalidWorkspace",
      shape.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "),
    );
  const { digest, ...body } = shape.data;
  const again = sha256Hex(
    new TextEncoder().encode(canonicalJson(body as unknown as CanonicalValue)),
  );
  if (again !== digest)
    throw new TimeMachineError("InvalidWorkspace", "export digest does not match its content");
  return shape.data;
}
