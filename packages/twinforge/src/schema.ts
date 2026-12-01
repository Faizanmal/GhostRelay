/**
 * TwinForge entity schema (ADR 0024): kind catalog, metrics, relationship types and the entity definition.
 * Values are integers only (invariant 7): positions in millimetres (Y up), rotation in whole degrees,
 * telemetry in milli-units. The kind catalog is versioned code in this release (R12.1).
 */
import { z } from "zod";
import { IdentifierSchema } from "@ghostrelay/kernel/core";

export const KIND_CATALOG_VERSION = 1;

export const METRICS = {
  temperature: { label: "Temperature", unit: "°C", decimals: 1 },
  humidity: { label: "Humidity", unit: "%RH", decimals: 0 },
  vibration: { label: "Vibration (RMS velocity)", unit: "mm/s", decimals: 2 },
  power: { label: "Active power", unit: "kW", decimals: 1 },
  current: { label: "Current", unit: "A", decimals: 1 },
  belt_speed: { label: "Belt speed", unit: "m/s", decimals: 2 },
  throughput: { label: "Throughput", unit: "items/min", decimals: 0 },
  door_open: { label: "Door open", unit: "state", decimals: 0 },
  battery: { label: "Battery", unit: "%", decimals: 0 },
  signal: { label: "Radio signal", unit: "dBm", decimals: 0 },
} as const;
export type Metric = keyof typeof METRICS;
export const METRIC_NAMES = Object.keys(METRICS) as Metric[];

export const CATEGORIES = [
  "spatial",
  "storage",
  "material_handling",
  "equipment",
  "maintenance",
  "electrical",
  "sensing",
  "network",
  "access",
] as const;
export type Category = (typeof CATEGORIES)[number];

type PropType = "int" | "string" | "bool";

export interface KindDef {
  label: string;
  category: Category;
  /** Default GLB model key (see apps/web/public/twin/models/manifest.json). */
  model: string;
  metrics: readonly Metric[];
  props: Readonly<Record<string, PropType>>;
}

export const KINDS = {
  zone: {
    label: "Zone",
    category: "spatial",
    model: "zone",
    metrics: [],
    props: { width: "int", depth: "int", purpose: "string" },
  },
  rack: {
    label: "Storage rack",
    category: "storage",
    model: "rack",
    metrics: [],
    props: { levels: "int", bays: "int", loadKg: "int" },
  },
  conveyor: {
    label: "Conveyor segment",
    category: "material_handling",
    model: "conveyor",
    metrics: ["belt_speed", "throughput"],
    props: { lengthMm: "int" },
  },
  sorter: {
    label: "Sorter",
    category: "material_handling",
    model: "sorter",
    metrics: ["throughput", "power"],
    props: {},
  },
  drive: {
    label: "Conveyor drive",
    category: "equipment",
    model: "drive",
    metrics: ["vibration", "temperature", "current", "power"],
    props: { ratedKw: "int" },
  },
  palletizer: {
    label: "Palletizer",
    category: "equipment",
    model: "palletizer",
    metrics: ["power", "temperature", "throughput"],
    props: {},
  },
  compressor: {
    label: "Air compressor",
    category: "equipment",
    model: "compressor",
    metrics: ["temperature", "power", "vibration"],
    props: { ratedKw: "int" },
  },
  hvac: {
    label: "HVAC unit",
    category: "equipment",
    model: "hvac",
    metrics: ["power", "temperature"],
    props: { coolingKw: "int" },
  },
  charger: {
    label: "Forklift charger",
    category: "equipment",
    model: "charger",
    metrics: ["power"],
    props: {},
  },
  agv: {
    label: "Autonomous vehicle",
    category: "equipment",
    model: "agv",
    metrics: ["battery"],
    props: {},
  },
  workbench: {
    label: "Workbench",
    category: "maintenance",
    model: "workbench",
    metrics: [],
    props: {},
  },
  parts_cabinet: {
    label: "Spare parts cabinet",
    category: "maintenance",
    model: "cabinet",
    metrics: [],
    props: {},
  },
  utility_feed: {
    label: "Utility feed",
    category: "electrical",
    model: "feed",
    metrics: ["power"],
    props: { kv: "int" },
  },
  switchgear: {
    label: "Main switchgear",
    category: "electrical",
    model: "switchgear",
    metrics: ["power", "current", "temperature"],
    props: {},
  },
  transformer: {
    label: "Transformer",
    category: "electrical",
    model: "transformer",
    metrics: ["temperature", "power"],
    props: { kva: "int" },
  },
  mcc: {
    label: "Motor control center",
    category: "electrical",
    model: "panel",
    metrics: ["power", "current", "temperature"],
    props: {},
  },
  ups: {
    label: "UPS",
    category: "electrical",
    model: "ups",
    metrics: ["battery", "power"],
    props: { kva: "int" },
  },
  distribution_board: {
    label: "Distribution board",
    category: "electrical",
    model: "panel_small",
    metrics: ["power"],
    props: {},
  },
  env_sensor: {
    label: "Environmental sensor",
    category: "sensing",
    model: "sensor",
    metrics: ["temperature", "humidity"],
    props: {},
  },
  vibration_sensor: {
    label: "Vibration sensor",
    category: "sensing",
    model: "sensor_small",
    metrics: [],
    props: {},
  },
  power_meter: {
    label: "Power meter",
    category: "sensing",
    model: "meter",
    metrics: [],
    props: {},
  },
  gateway: {
    label: "IoT gateway",
    category: "network",
    model: "gateway",
    metrics: ["signal"],
    props: {},
  },
  wireless_ap: {
    label: "Wireless access point",
    category: "network",
    model: "ap",
    metrics: ["signal"],
    props: {},
  },
  dock_door: {
    label: "Dock door",
    category: "access",
    model: "dock_door",
    metrics: ["door_open"],
    props: {},
  },
  personnel_gate: {
    label: "Personnel gate",
    category: "access",
    model: "gate",
    metrics: ["door_open"],
    props: {},
  },
  emergency_exit: {
    label: "Emergency exit",
    category: "access",
    model: "exit",
    metrics: ["door_open"],
    props: {},
  },
} as const satisfies Record<string, KindDef>;
export type Kind = keyof typeof KINDS;
export const KIND_NAMES = Object.keys(KINDS) as Kind[];

export function kindDef(kind: string): KindDef | undefined {
  return (KINDS as Record<string, KindDef>)[kind];
}

export const RELATIONS = [
  "depends_on",
  "powered_by",
  "feeds",
  "monitors",
  "located_in",
  "backs_up",
  "connected_to",
] as const;
export type Relation = (typeof RELATIONS)[number];
export const RELATION_LABELS: Record<Relation, string> = {
  depends_on: "depends on",
  powered_by: "is powered by",
  feeds: "feeds",
  monitors: "monitors",
  located_in: "is located in",
  backs_up: "backs up",
  connected_to: "is connected to",
};

export const CRITICALITIES = ["low", "medium", "high", "critical"] as const;
export type Criticality = (typeof CRITICALITIES)[number];

/** Bounds of the site in millimetres. Positions outside are rejected. */
export const SITE_BOUNDS_MM = 500_000;

const mm = z.number().int().min(-SITE_BOUNDS_MM).max(SITE_BOUNDS_MM);
export const Vec3Schema = z.object({ x: mm, y: mm, z: mm }).strict();
export type Vec3 = z.infer<typeof Vec3Schema>;
export const RotationSchema = z.number().int().min(0).max(359);
export const TwinClockSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const StreamDefSchema = z
  .object({
    streamId: IdentifierSchema,
    metric: z.enum(METRIC_NAMES as [Metric, ...Metric[]]),
    /** Entity through which the readings are delivered (sensor or meter), or null when measured directly. */
    via: IdentifierSchema.nullable(),
  })
  .strict();
export type StreamDef = z.infer<typeof StreamDefSchema>;

const PropValue = z.union([z.string().max(200), z.number().int(), z.boolean()]);
export const PropsSchema = z
  .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,31}$/), PropValue)
  .refine((p) => Object.keys(p).length <= 20, "at most 20 properties");
export type Props = z.infer<typeof PropsSchema>;

export const ModelKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const EntityDefinitionSchema = z
  .object({
    kind: z.enum(KIND_NAMES as [Kind, ...Kind[]]),
    name: z.string().trim().min(1).max(120),
    tag: z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,23}$/, "tags are upper-case, e.g. CV-03"),
    zoneId: IdentifierSchema.nullable(),
    position: Vec3Schema,
    rotationDeg: RotationSchema,
    model: ModelKeySchema,
    criticality: z.enum(CRITICALITIES),
    props: PropsSchema,
    streams: z.array(StreamDefSchema).max(8),
    /** Link to a physical asset record (`rm_assets`), or null. */
    physicalAssetId: IdentifierSchema.nullable(),
  })
  .strict();
export type EntityDefinition = z.infer<typeof EntityDefinitionSchema>;

/** Kind-level checks Zod cannot express per kind: allowed metrics and property types. */
export function kindProblems(def: EntityDefinition): string[] {
  const k = kindDef(def.kind);
  if (!k) return [`unknown kind ${def.kind}`];
  const problems: string[] = [];
  for (const s of def.streams) {
    if (!k.metrics.includes(s.metric)) problems.push(`${k.label} cannot have a ${s.metric} stream`);
  }
  const ids = def.streams.map((s) => s.streamId);
  if (new Set(ids).size !== ids.length) problems.push("stream ids must be unique");
  for (const [name, value] of Object.entries(def.props)) {
    const t = k.props[name];
    if (!t) {
      problems.push(`${k.label} has no property ${name}`);
      continue;
    }
    const actual =
      typeof value === "number" ? "int" : typeof value === "boolean" ? "bool" : "string";
    if (actual !== t) problems.push(`${name} must be ${t}`);
  }
  return problems;
}

/** Fields that `twin.entity.updated` may change, with their schemas. Position/rotation use `placed`. */
export const UPDATABLE_FIELDS = {
  name: EntityDefinitionSchema.shape.name,
  tag: EntityDefinitionSchema.shape.tag,
  zoneId: EntityDefinitionSchema.shape.zoneId,
  model: EntityDefinitionSchema.shape.model,
  criticality: EntityDefinitionSchema.shape.criticality,
  props: EntityDefinitionSchema.shape.props,
  streams: EntityDefinitionSchema.shape.streams,
  physicalAssetId: EntityDefinitionSchema.shape.physicalAssetId,
} as const;
export type UpdatableField = keyof typeof UPDATABLE_FIELDS;
export const UPDATABLE_FIELD_NAMES = Object.keys(UPDATABLE_FIELDS) as UpdatableField[];

/** Format a milli-unit value for display. */
export function formatValue(metric: Metric, milli: number): string {
  const m = METRICS[metric];
  if (metric === "door_open") return milli >= 500 ? "open" : "closed";
  return `${(milli / 1000).toFixed(m.decimals)} ${m.unit}`;
}
