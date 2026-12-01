/**
 * Read model over the `tw_*` projection rows: live entities, live relationships (dangling ones hidden,
 * R1.5) and the stream index. Works on the kernel or on a reconstructed historical view.
 */
import type { CanonicalValue, Row } from "@ghostrelay/kernel/core";
import type { Criticality, Kind, Metric, Props, Relation, StreamDef, Vec3 } from "./schema";

export interface RowSource {
  rows(table: string): Row[];
  get(table: string, id: string): Row | undefined;
}

export interface Assertion {
  state: string;
  reason: string;
  expiresAt: number;
  by: string;
  at: number;
}

export interface HistoryEntry {
  op: string;
  fields?: string[];
  values?: Record<string, CanonicalValue>;
  state?: string;
  by: string;
  at: number;
  event: string;
  overrode?: { field: string; value: CanonicalValue; by: string; at: number; event: string }[];
}

export interface TwinEntity {
  id: string;
  kind: Kind;
  name: string;
  tag: string;
  zoneId: string | null;
  position: Vec3;
  rotationDeg: number;
  model: string;
  criticality: Criticality;
  props: Props;
  streams: StreamDef[];
  physicalAssetId: string | null;
  retired: boolean;
  conflicts: string[];
  warnings: string[];
  assertion: Assertion | null;
  history: HistoryEntry[];
  definedBy: string;
}

export interface TwinEdge {
  id: string;
  src: string;
  rel: Relation;
  dst: string;
}

export interface StreamInfo extends StreamDef {
  entityId: string;
}

export interface TwinModel {
  entities: ReadonlyMap<string, TwinEntity>;
  /** Live relationships between live entities. */
  edges: readonly TwinEdge[];
  /** Relationships hidden because an endpoint is retired or missing (retained in the ledger). */
  hiddenEdges: readonly TwinEdge[];
  streams: ReadonlyMap<string, StreamInfo>;
}

const s = (v: CanonicalValue | undefined): string => (typeof v === "string" ? v : "");

export function entityFromRow(r: Row): TwinEntity {
  return {
    id: r.id,
    kind: s(r["kind"]) as Kind,
    name: s(r["name"]),
    tag: s(r["tag"]),
    zoneId: typeof r["zoneId"] === "string" ? r["zoneId"] : null,
    position: (r["position"] as unknown as Vec3 | null) ?? { x: 0, y: 0, z: 0 },
    rotationDeg: typeof r["rotationDeg"] === "number" ? r["rotationDeg"] : 0,
    model: s(r["model"]),
    criticality: (s(r["criticality"]) || "low") as Criticality,
    props: (r["props"] as unknown as Props | null) ?? {},
    streams: (r["streams"] as unknown as StreamDef[] | null) ?? [],
    physicalAssetId: typeof r["physicalAssetId"] === "string" ? r["physicalAssetId"] : null,
    retired: r["retired"] === true,
    conflicts: (r["conflicts"] as string[] | undefined) ?? [],
    warnings: (r["warnings"] as string[] | undefined) ?? [],
    assertion: (r["assertion"] as unknown as Assertion | null | undefined) ?? null,
    history: (r["history"] as unknown as HistoryEntry[] | undefined) ?? [],
    definedBy: s(r["definedBy"]),
  };
}

export function buildModel(src: RowSource, includeRetired = false): TwinModel {
  const entities = new Map<string, TwinEntity>();
  for (const r of src.rows("tw_entities")) {
    const e = entityFromRow(r);
    if (includeRetired || !e.retired) entities.set(e.id, e);
  }
  const edges: TwinEdge[] = [];
  const hiddenEdges: TwinEdge[] = [];
  for (const r of src.rows("tw_edges")) {
    if (r["removed"] === true) continue;
    const edge: TwinEdge = {
      id: r.id,
      src: s(r["src"]),
      rel: s(r["rel"]) as Relation,
      dst: s(r["dst"]),
    };
    const a = entities.get(edge.src);
    const b = entities.get(edge.dst);
    if (a && b && !a.retired && !b.retired) edges.push(edge);
    else hiddenEdges.push(edge);
  }
  edges.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const streams = new Map<string, StreamInfo>();
  for (const e of entities.values()) {
    if (e.retired) continue;
    for (const st of e.streams) streams.set(st.streamId, { ...st, entityId: e.id });
  }
  return { entities, edges, hiddenEdges, streams };
}

export const streamIdFor = (entityId: string, metric: Metric): string => `${entityId}.${metric}`;
