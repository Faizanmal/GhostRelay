/**
 * Before-and-after comparison (requirements R7): row-level diff of two states, event-level diff of two cuts,
 * and an evidence artifact with a canonical digest that TrustVault can seal.
 */
import { canonicalJson, sha256Hex, type CanonicalValue, type Row } from "@ghostrelay/kernel/core";
import type { Cut, ResolvedCut } from "./cut";
import type { HistoricalState, Replayer } from "./replay";

export interface FieldChange {
  field: string;
  before: CanonicalValue | null;
  after: CanonicalValue | null;
  /** The field did not exist before / does not exist after (distinct from an explicit null). */
  absentBefore: boolean;
  absentAfter: boolean;
}

export interface RowChange {
  id: string;
  fields: FieldChange[];
}

export interface TableDiff {
  table: string;
  added: Row[];
  removed: Row[];
  changed: RowChange[];
}

export interface StateDiff {
  tables: TableDiff[];
  /** Events in B's cut but not A's, and the reverse. */
  eventsAdded: string[];
  eventsRemoved: string[];
  summary: { added: number; removed: number; changed: number; tablesTouched: number };
}

const same = (a: CanonicalValue | undefined, b: CanonicalValue | undefined): boolean =>
  canonicalJson(a ?? null) === canonicalJson(b ?? null);

function diffRows(table: string, a: readonly Row[], b: readonly Row[]): TableDiff {
  const am = new Map(a.map((r) => [r.id, r]));
  const bm = new Map(b.map((r) => [r.id, r]));
  const added: Row[] = [];
  const removed: Row[] = [];
  const changed: RowChange[] = [];
  for (const [id, row] of [...bm].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const before = am.get(id);
    if (!before) {
      added.push(row);
      continue;
    }
    if (before === row) continue;
    const fields: FieldChange[] = [];
    for (const f of new Set([...Object.keys(before), ...Object.keys(row)])) {
      const x = before[f];
      const y = row[f];
      if (!same(x, y) || (x === undefined) !== (y === undefined))
        fields.push({
          field: f,
          before: x ?? null,
          after: y ?? null,
          absentBefore: x === undefined,
          absentAfter: y === undefined,
        });
    }
    fields.sort((p, q) => (p.field < q.field ? -1 : 1));
    if (fields.length) changed.push({ id, fields });
  }
  for (const [id, row] of [...am].sort(([x], [y]) => (x < y ? -1 : 1)))
    if (!bm.has(id)) removed.push(row);
  return { table, added, removed, changed };
}

export function diffStates(
  a: HistoricalState,
  b: HistoricalState,
  cutA?: ResolvedCut,
  cutB?: ResolvedCut,
): StateDiff {
  const names = [...new Set([...a.tableNames(), ...b.tableNames()])].sort();
  const tables = names
    .map((t) => diffRows(t, a.rows(t), b.rows(t)))
    .filter((d) => d.added.length || d.removed.length || d.changed.length);
  let eventsAdded: string[] = [];
  let eventsRemoved: string[] = [];
  if (cutA && cutB) {
    eventsAdded = cutB.events.filter((e) => !cutA.ids.has(e.id)).map((e) => e.id);
    eventsRemoved = cutA.events.filter((e) => !cutB.ids.has(e.id)).map((e) => e.id);
  }
  return {
    tables,
    eventsAdded,
    eventsRemoved,
    summary: {
      added: tables.reduce((n, t) => n + t.added.length, 0),
      removed: tables.reduce((n, t) => n + t.removed.length, 0),
      changed: tables.reduce((n, t) => n + t.changed.length, 0),
      tablesTouched: tables.length,
    },
  };
}

/** Apply a diff to rows of table `table` (used to check that a diff is complete: A + diff = B). */
export function applyTableDiff(rows: readonly Row[], d: TableDiff | undefined): Row[] {
  if (!d) return [...rows];
  const m = new Map(rows.map((r) => [r.id, r]));
  for (const r of d.removed) m.delete(r.id);
  for (const r of d.added) m.set(r.id, r);
  for (const c of d.changed) {
    const cur = m.get(c.id);
    if (!cur) continue;
    const next: Record<string, CanonicalValue> = { ...cur };
    const drop = new Set<string>();
    for (const f of c.fields) {
      if (f.absentAfter) drop.add(f.field);
      else next[f.field] = f.after;
    }
    m.set(c.id, Object.fromEntries(Object.entries(next).filter(([k]) => !drop.has(k))) as Row);
  }
  return [...m.values()];
}

export const DIFF_ARTIFACT_SCHEMA = "ghostrelay.timemachine.diff/1";

export interface DiffArtifact {
  schema: typeof DIFF_ARTIFACT_SCHEMA;
  /** True when either side is a scenario state. */
  simulated: boolean;
  a: { cut: Cut; stateHash: string; eventCount: number; simulated: boolean };
  b: { cut: Cut; stateHash: string; eventCount: number; simulated: boolean };
  summary: StateDiff["summary"];
  eventsAdded: string[];
  eventsRemoved: string[];
  tables: TableDiff[];
  /** SHA-256 of the canonical form of every field above. TrustVault can seal this digest. */
  digest: string;
}

function side(s: HistoricalState): DiffArtifact["a"] {
  return {
    cut: s.meta.cut,
    stateHash: s.stateHash(),
    eventCount: s.meta.eventCount,
    simulated: s.simulated,
  };
}

export function diffArtifact(a: HistoricalState, b: HistoricalState, d: StateDiff): DiffArtifact {
  const body = {
    schema: DIFF_ARTIFACT_SCHEMA,
    simulated: a.simulated || b.simulated,
    a: side(a),
    b: side(b),
    summary: d.summary,
    eventsAdded: d.eventsAdded,
    eventsRemoved: d.eventsRemoved,
    tables: d.tables,
  };
  const digest = sha256Hex(
    new TextEncoder().encode(canonicalJson(body as unknown as CanonicalValue)),
  );
  return { ...body, schema: DIFF_ARTIFACT_SCHEMA, digest };
}

/** Recompute the digest of an artifact (tamper check). */
export function artifactDigestOk(artifact: DiffArtifact): boolean {
  const { digest, ...body } = artifact;
  return (
    sha256Hex(new TextEncoder().encode(canonicalJson(body as unknown as CanonicalValue))) === digest
  );
}

export interface Comparison {
  a: HistoricalState;
  b: HistoricalState;
  diff: StateDiff;
  artifact: DiffArtifact;
}

/**
 * Compare two cuts. States are folded from empty (no checkpoint cache) so the artifact does not depend on
 * local cache integrity. Pass `fast: true` for interactive previews.
 */
export function compareCuts(
  replayer: Replayer,
  cutA: Cut,
  cutB: Cut,
  o: { suspect?: "exclude" | "include"; fast?: boolean } = {},
): Comparison {
  const suspect = o.suspect ?? "exclude";
  const ra = replayer.resolve(cutA, suspect);
  const rb = replayer.resolve(cutB, suspect);
  const a = o.fast ? replayer.stateAt(ra) : replayer.stateFromScratch(ra);
  const b = o.fast ? replayer.stateAt(rb) : replayer.stateFromScratch(rb);
  const diff = diffStates(a, b, ra, rb);
  return { a, b, diff, artifact: diffArtifact(a, b, diff) };
}
