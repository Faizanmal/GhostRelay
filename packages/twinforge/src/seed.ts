/**
 * Demo twin: an original 80 m × 50 m distribution warehouse ("North Harbor DC"). Deterministic ids so the
 * Node publisher and every browser agree on stream ids. All telemetry for it is SIMULATED.
 *
 * Layout (metres, X east, Z south, origin at the building center):
 *   Receiving      x −40..−24, z −25..25   dock doors on the west wall
 *   Storage        x −24..16,  z −25..6    six rack rows
 *   Pick & pack    x −24..16,  z 6..25     conveyor line and sorter
 *   Shipping       x 16..40,   z 0..25     palletizer, dock doors on the east wall
 *   Maintenance    x 16..40,   z −25..−11  workbenches, parts, compressor, chargers
 *   Electrical     x 16..40,   z −11..0    switchgear, transformer, MCCs, UPS, boards
 */
import type { TwinCommand } from "./commands";
import { relationshipId } from "./events";
import type { StreamInfo, TwinEntity, TwinModel } from "./model";
import {
  KINDS,
  type Criticality,
  type Kind,
  type Metric,
  type Props,
  type Relation,
  type StreamDef,
} from "./schema";

export const BUILDING = { widthMm: 80_000, depthMm: 50_000, heightMm: 10_000 } as const;
export const DEMO_SEED = 20261115;

interface E {
  id: string;
  kind: Kind;
  name: string;
  tag: string;
  zone: string | null;
  x: number;
  z: number;
  y?: number;
  rot?: number;
  crit?: Criticality;
  props?: Props;
  /** Streams: metric list, optionally with the delivering device. */
  streams?: (Metric | [Metric, string])[];
}

const m = (v: number) => Math.round(v * 1000);

function zones(): E[] {
  const z = (
    id: string,
    name: string,
    tag: string,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    purpose: string,
  ): E => ({
    id,
    kind: "zone",
    name,
    tag,
    zone: null,
    x: (x0 + x1) / 2,
    z: (z0 + z1) / 2,
    crit: "medium",
    props: { width: m(x1 - x0), depth: m(z1 - z0), purpose },
  });
  return [
    z("zone-rcv", "Receiving", "Z-RCV", -40, -24, -25, 25, "receiving"),
    z("zone-sto", "High-bay storage", "Z-STO", -24, 16, -25, 6, "storage"),
    z("zone-pck", "Pick and pack", "Z-PCK", -24, 16, 6, 25, "picking"),
    z("zone-shp", "Shipping", "Z-SHP", 16, 40, 0, 25, "shipping"),
    z("zone-mnt", "Maintenance bay", "Z-MNT", 16, 40, -25, -11, "maintenance"),
    z("zone-elc", "Electrical room", "Z-ELC", 16, 40, -11, 0, "electrical"),
  ];
}

function racks(): E[] {
  const out: E[] = [];
  const rows = [-22.2, -19.8, -14.2, -11.8, -6.2, -3.8];
  rows.forEach((rz, ri) => {
    for (let s = 0; s < 4; s++) {
      const n = ri * 4 + s + 1;
      out.push({
        id: `rk-${String(n).padStart(2, "0")}`,
        kind: "rack",
        name: `Rack row ${String.fromCharCode(65 + ri)} section ${String(s + 1)}`,
        tag: `RK-${String.fromCharCode(65 + ri)}${String(s + 1)}`,
        zone: "zone-sto",
        x: -16.95 + s * 8.3,
        z: rz,
        rot: ri % 2 === 0 ? 0 : 180,
        crit: "low",
        props: { levels: 5, bays: 3, loadKg: 9000 },
      });
    }
  });
  return out;
}

function line(): E[] {
  const out: E[] = [];
  const cz = 13;
  const conv = (n: number, x: number, drive: string): E => ({
    id: `cv-${String(n).padStart(2, "0")}`,
    kind: "conveyor",
    name: `Conveyor segment ${String(n)}`,
    tag: `CV-${String(n).padStart(2, "0")}`,
    zone: x < 16 ? "zone-pck" : "zone-shp",
    x,
    z: cz,
    y: 0,
    crit: "medium",
    props: { lengthMm: 6000 },
    streams: [
      ["belt_speed", drive],
      ["throughput", drive],
    ],
  });
  [-35, -29, -23, -17].forEach((x, i) => out.push(conv(i + 1, x, i < 2 ? "vs-01" : "vs-02")));
  [3, 9, 15, 21].forEach((x, i) => out.push(conv(i + 5, x, i < 2 ? "vs-03" : "vs-04")));
  out.push({
    id: "srt-01",
    kind: "sorter",
    name: "Cross-belt sorter",
    tag: "SRT-01",
    zone: "zone-pck",
    x: -7,
    z: cz,
    crit: "critical",
    streams: [
      ["throughput", "pm-01"],
      ["power", "pm-01"],
    ],
  });
  out.push({
    id: "pal-01",
    kind: "palletizer",
    name: "Robotic palletizer",
    tag: "PAL-01",
    zone: "zone-shp",
    x: 29,
    z: cz,
    crit: "high",
    streams: [
      ["power", "pm-02"],
      ["temperature", "pm-02"],
      ["throughput", "pm-02"],
    ],
  });
  const drive = (n: number, x: number, meter: string): E => ({
    id: `dr-${String(n).padStart(2, "0")}`,
    kind: "drive",
    name: `Conveyor drive ${String(n)}`,
    tag: `DR-${String(n).padStart(2, "0")}`,
    zone: x < 16 ? "zone-pck" : "zone-shp",
    x,
    z: cz + 1.9,
    crit: "high",
    props: { ratedKw: 11 },
    streams: [
      ["vibration", `vs-${String(n).padStart(2, "0")}`],
      ["temperature", `vs-${String(n).padStart(2, "0")}`],
      ["current", meter],
      ["power", meter],
    ],
  });
  out.push(
    drive(1, -32, "pm-01"),
    drive(2, -20, "pm-01"),
    drive(3, 6, "pm-02"),
    drive(4, 18, "pm-02"),
  );
  [-32, -20, 6, 18].forEach((x, i) =>
    out.push({
      id: `vs-0${String(i + 1)}`,
      kind: "vibration_sensor",
      name: `Vibration sensor on DR-0${String(i + 1)}`,
      tag: `VS-0${String(i + 1)}`,
      zone: x < 16 ? "zone-pck" : "zone-shp",
      x: x + 0.7,
      z: cz + 1.9,
      y: 0.9,
      crit: "low",
    }),
  );
  return out;
}

function electrical(): E[] {
  return [
    {
      id: "feed-01",
      kind: "utility_feed",
      name: "Utility feed (11 kV)",
      tag: "FEED-01",
      zone: null,
      x: 42.5,
      z: -6,
      crit: "critical",
      props: { kv: 11 },
      streams: [["power", "pm-03"]],
    },
    {
      id: "swg-01",
      kind: "switchgear",
      name: "Main switchgear",
      tag: "SWG-01",
      zone: "zone-elc",
      x: 37.5,
      z: -6,
      rot: 270,
      crit: "critical",
      streams: [
        ["power", "pm-03"],
        ["current", "pm-03"],
        ["temperature", "pm-03"],
      ],
    },
    {
      id: "tx-01",
      kind: "transformer",
      name: "Transformer 11/0.4 kV",
      tag: "TX-01",
      zone: "zone-elc",
      x: 33,
      z: -3,
      crit: "critical",
      props: { kva: 1000 },
      streams: [
        ["temperature", "pm-03"],
        ["power", "pm-03"],
      ],
    },
    {
      id: "mcc-a",
      kind: "mcc",
      name: "MCC A (receiving line)",
      tag: "MCC-A",
      zone: "zone-elc",
      x: 27,
      z: -9.6,
      crit: "critical",
      streams: [
        ["power", "pm-01"],
        ["current", "pm-01"],
        ["temperature", "pm-01"],
      ],
    },
    {
      id: "mcc-b",
      kind: "mcc",
      name: "MCC B (shipping line)",
      tag: "MCC-B",
      zone: "zone-elc",
      x: 23,
      z: -9.6,
      crit: "critical",
      streams: [
        ["power", "pm-02"],
        ["current", "pm-02"],
        ["temperature", "pm-02"],
      ],
    },
    {
      id: "db-hvac",
      kind: "distribution_board",
      name: "HVAC distribution board",
      tag: "DB-HVAC",
      zone: "zone-elc",
      x: 19,
      z: -9.6,
      crit: "high",
      streams: [["power", "pm-03"]],
    },
    {
      id: "db-net",
      kind: "distribution_board",
      name: "Network and controls board",
      tag: "DB-NET",
      zone: "zone-elc",
      x: 19,
      z: -1.2,
      crit: "high",
      streams: [["power", "pm-03"]],
    },
    {
      id: "db-aux",
      kind: "distribution_board",
      name: "Auxiliary board (docks, maintenance)",
      tag: "DB-AUX",
      zone: "zone-elc",
      x: 23,
      z: -1.2,
      crit: "medium",
      streams: [["power", "pm-03"]],
    },
    {
      id: "ups-01",
      kind: "ups",
      name: "UPS for controls",
      tag: "UPS-01",
      zone: "zone-elc",
      x: 27,
      z: -1.2,
      crit: "high",
      props: { kva: 20 },
      streams: [
        ["battery", "gw-03"],
        ["power", "gw-03"],
      ],
    },
    {
      id: "pm-01",
      kind: "power_meter",
      name: "Power meter MCC A",
      tag: "PM-01",
      zone: "zone-elc",
      x: 27,
      z: -8.7,
      y: 1.6,
      crit: "low",
    },
    {
      id: "pm-02",
      kind: "power_meter",
      name: "Power meter MCC B",
      tag: "PM-02",
      zone: "zone-elc",
      x: 23,
      z: -8.7,
      y: 1.6,
      crit: "low",
    },
    {
      id: "pm-03",
      kind: "power_meter",
      name: "Power meter main",
      tag: "PM-03",
      zone: "zone-elc",
      x: 36.6,
      z: -4.5,
      y: 1.6,
      crit: "low",
    },
  ];
}

function environment(): E[] {
  const env = (n: number, zone: string, x: number, z: number): E => ({
    id: `env-${String(n).padStart(2, "0")}`,
    kind: "env_sensor",
    name: `Environment sensor ${String(n)}`,
    tag: `ENV-${String(n).padStart(2, "0")}`,
    zone,
    x,
    z,
    y: 2.5,
    crit: "low",
    streams: ["temperature", "humidity"],
  });
  return [
    env(1, "zone-rcv", -36, -15),
    env(2, "zone-rcv", -36, 12),
    env(3, "zone-sto", -18, -17),
    env(4, "zone-sto", -2, -17),
    env(5, "zone-sto", -18, -1),
    env(6, "zone-sto", 10, -9),
    env(7, "zone-pck", -14, 21),
    env(8, "zone-pck", 6, 21),
    env(9, "zone-shp", 30, 21),
    env(10, "zone-mnt", 30, -18),
    env(11, "zone-elc", 31, -6),
    {
      id: "gw-01",
      kind: "gateway",
      name: "IoT gateway west",
      tag: "GW-01",
      zone: "zone-rcv",
      x: -38,
      z: 0,
      y: 3,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "gw-02",
      kind: "gateway",
      name: "IoT gateway line",
      tag: "GW-02",
      zone: "zone-pck",
      x: -4,
      z: 24,
      y: 3,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "gw-03",
      kind: "gateway",
      name: "IoT gateway east",
      tag: "GW-03",
      zone: "zone-elc",
      x: 17,
      z: -5,
      y: 3,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "ap-01",
      kind: "wireless_ap",
      name: "Wireless AP receiving",
      tag: "AP-01",
      zone: "zone-rcv",
      x: -32,
      z: 0,
      y: 8,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "ap-02",
      kind: "wireless_ap",
      name: "Wireless AP storage",
      tag: "AP-02",
      zone: "zone-sto",
      x: -4,
      z: -10,
      y: 8,
      crit: "high",
      streams: ["signal"],
    },
    {
      id: "ap-03",
      kind: "wireless_ap",
      name: "Wireless AP storage (redundant)",
      tag: "AP-03",
      zone: "zone-sto",
      x: 8,
      z: -18,
      y: 8,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "ap-04",
      kind: "wireless_ap",
      name: "Wireless AP shipping",
      tag: "AP-04",
      zone: "zone-shp",
      x: 28,
      z: 8,
      y: 8,
      crit: "medium",
      streams: ["signal"],
    },
    {
      id: "hvac-01",
      kind: "hvac",
      name: "HVAC unit storage",
      tag: "HVAC-01",
      zone: "zone-sto",
      x: -4,
      z: -24,
      y: 0,
      crit: "high",
      props: { coolingKw: 120 },
      streams: [
        ["power", "gw-03"],
        ["temperature", "gw-03"],
      ],
    },
    {
      id: "hvac-02",
      kind: "hvac",
      name: "HVAC unit pick and pack",
      tag: "HVAC-02",
      zone: "zone-pck",
      x: 8,
      z: 24,
      y: 0,
      rot: 180,
      crit: "high",
      props: { coolingKw: 80 },
      streams: [
        ["power", "gw-03"],
        ["temperature", "gw-03"],
      ],
    },
    {
      id: "agv-01",
      kind: "agv",
      name: "Autonomous tugger 1",
      tag: "AGV-01",
      zone: "zone-sto",
      x: -10,
      z: -8.9,
      crit: "medium",
      streams: [["battery", "ap-02"]],
    },
    {
      id: "agv-02",
      kind: "agv",
      name: "Autonomous tugger 2",
      tag: "AGV-02",
      zone: "zone-sto",
      x: 4,
      z: -16.8,
      rot: 90,
      crit: "medium",
      streams: [["battery", "ap-02"]],
    },
  ];
}

function maintenanceAndAccess(): E[] {
  return [
    {
      id: "wb-01",
      kind: "workbench",
      name: "Workbench 1",
      tag: "WB-01",
      zone: "zone-mnt",
      x: 22,
      z: -23.5,
      crit: "low",
    },
    {
      id: "wb-02",
      kind: "workbench",
      name: "Workbench 2",
      tag: "WB-02",
      zone: "zone-mnt",
      x: 26,
      z: -23.5,
      crit: "low",
    },
    {
      id: "cab-01",
      kind: "parts_cabinet",
      name: "Spare parts: drives and bearings",
      tag: "CAB-01",
      zone: "zone-mnt",
      x: 31,
      z: -24,
      crit: "medium",
    },
    {
      id: "cab-02",
      kind: "parts_cabinet",
      name: "Spare parts: electrical",
      tag: "CAB-02",
      zone: "zone-mnt",
      x: 33.5,
      z: -24,
      crit: "medium",
    },
    {
      id: "cmp-01",
      kind: "compressor",
      name: "Air compressor",
      tag: "CMP-01",
      zone: "zone-mnt",
      x: 37.5,
      z: -21,
      rot: 270,
      crit: "high",
      props: { ratedKw: 30 },
      streams: [
        ["temperature", "gw-03"],
        ["power", "gw-03"],
        ["vibration", "gw-03"],
      ],
    },
    {
      id: "chg-01",
      kind: "charger",
      name: "Forklift charger 1",
      tag: "CHG-01",
      zone: "zone-mnt",
      x: 18,
      z: -16,
      rot: 90,
      crit: "low",
      streams: [["power", "gw-03"]],
    },
    {
      id: "chg-02",
      kind: "charger",
      name: "Forklift charger 2",
      tag: "CHG-02",
      zone: "zone-mnt",
      x: 18,
      z: -14,
      rot: 90,
      crit: "low",
      streams: [["power", "gw-03"]],
    },
    {
      id: "chg-03",
      kind: "charger",
      name: "Forklift charger 3",
      tag: "CHG-03",
      zone: "zone-mnt",
      x: 18,
      z: -12,
      rot: 90,
      crit: "low",
      streams: [["power", "gw-03"]],
    },
    ...[-18, -8, 2].map((z, i): E => ({
      id: `dock-r${String(i + 1)}`,
      kind: "dock_door",
      name: `Receiving dock ${String(i + 1)}`,
      tag: `DOCK-R${String(i + 1)}`,
      zone: "zone-rcv",
      x: -39.8,
      z,
      rot: 90,
      crit: "medium",
      streams: [["door_open", "gw-01"]],
    })),
    ...[6, 12, 18].map((z, i): E => ({
      id: `dock-s${String(i + 1)}`,
      kind: "dock_door",
      name: `Shipping dock ${String(i + 1)}`,
      tag: `DOCK-S${String(i + 1)}`,
      zone: "zone-shp",
      x: 39.8,
      z,
      rot: 270,
      crit: "medium",
      streams: [["door_open", "gw-03"]],
    })),
    {
      id: "gate-01",
      kind: "personnel_gate",
      name: "Staff entrance turnstile",
      tag: "GATE-01",
      zone: "zone-pck",
      x: -16,
      z: 24.8,
      crit: "medium",
      streams: [["door_open", "gw-02"]],
    },
    {
      id: "gate-02",
      kind: "personnel_gate",
      name: "Maintenance access gate",
      tag: "GATE-02",
      zone: "zone-mnt",
      x: 16,
      z: -18,
      rot: 90,
      crit: "medium",
      streams: [["door_open", "gw-03"]],
    },
    {
      id: "exit-01",
      kind: "emergency_exit",
      name: "Emergency exit north-west",
      tag: "EXIT-01",
      zone: "zone-sto",
      x: -20,
      z: -24.8,
      crit: "critical",
      streams: [["door_open", "gw-01"]],
    },
    {
      id: "exit-02",
      kind: "emergency_exit",
      name: "Emergency exit north",
      tag: "EXIT-02",
      zone: "zone-sto",
      x: 10,
      z: -24.8,
      crit: "critical",
      streams: [["door_open", "gw-02"]],
    },
    {
      id: "exit-03",
      kind: "emergency_exit",
      name: "Emergency exit south-east",
      tag: "EXIT-03",
      zone: "zone-shp",
      x: 36,
      z: 24.8,
      crit: "critical",
      streams: [["door_open", "gw-03"]],
    },
  ];
}

export function demoEntities(): E[] {
  return [
    ...zones(),
    ...racks(),
    ...line(),
    ...electrical(),
    ...environment(),
    ...maintenanceAndAccess(),
  ];
}

export function demoRelationships(): [string, Relation, string][] {
  const r: [string, Relation, string][] = [];
  // Power chain.
  r.push(
    ["swg-01", "powered_by", "feed-01"],
    ["tx-01", "powered_by", "swg-01"],
    ["db-hvac", "powered_by", "swg-01"],
  );
  r.push(
    ["mcc-a", "powered_by", "tx-01"],
    ["mcc-b", "powered_by", "tx-01"],
    ["db-net", "powered_by", "tx-01"],
    ["db-aux", "powered_by", "tx-01"],
  );
  r.push(["ups-01", "powered_by", "db-net"], ["ups-01", "backs_up", "db-net"]);
  r.push(
    ["dr-01", "powered_by", "mcc-a"],
    ["dr-02", "powered_by", "mcc-a"],
    ["srt-01", "powered_by", "mcc-a"],
  );
  r.push(
    ["dr-03", "powered_by", "mcc-b"],
    ["dr-04", "powered_by", "mcc-b"],
    ["pal-01", "powered_by", "mcc-b"],
  );
  r.push(["hvac-01", "powered_by", "db-hvac"], ["hvac-02", "powered_by", "db-hvac"]);
  r.push(
    ["cmp-01", "powered_by", "db-aux"],
    ["chg-01", "powered_by", "db-aux"],
    ["chg-02", "powered_by", "db-aux"],
    ["chg-03", "powered_by", "db-aux"],
  );
  for (const d of ["dock-r1", "dock-r2", "dock-r3", "dock-s1", "dock-s2", "dock-s3"])
    r.push([d, "powered_by", "db-aux"]);
  for (const n of [
    "gw-01",
    "gw-02",
    "gw-03",
    "ap-01",
    "ap-02",
    "ap-03",
    "ap-04",
    "gate-01",
    "gate-02",
  ])
    r.push([n, "powered_by", "db-net"]);
  // Material flow: drives move belts; segments feed the next one.
  r.push(
    ["cv-01", "depends_on", "dr-01"],
    ["cv-02", "depends_on", "dr-01"],
    ["cv-03", "depends_on", "dr-02"],
    ["cv-04", "depends_on", "dr-02"],
  );
  r.push(
    ["cv-05", "depends_on", "dr-03"],
    ["cv-06", "depends_on", "dr-03"],
    ["cv-07", "depends_on", "dr-04"],
    ["cv-08", "depends_on", "dr-04"],
  );
  const flow = [
    "cv-01",
    "cv-02",
    "cv-03",
    "cv-04",
    "srt-01",
    "cv-05",
    "cv-06",
    "cv-07",
    "cv-08",
    "pal-01",
  ];
  flow.slice(1).forEach((dst, i) => r.push([flow[i] ?? dst, "feeds", dst]));
  // Vehicles need the wireless network; AP-03 backs up AP-02.
  r.push(
    ["agv-01", "depends_on", "ap-02"],
    ["agv-02", "depends_on", "ap-02"],
    ["ap-03", "backs_up", "ap-02"],
  );
  // Sensing: sensors monitor equipment and report through gateways.
  for (let i = 1; i <= 4; i++)
    r.push(
      [`vs-0${String(i)}`, "monitors", `dr-0${String(i)}`],
      [`vs-0${String(i)}`, "connected_to", "gw-02"],
    );
  r.push(
    ["pm-01", "monitors", "mcc-a"],
    ["pm-02", "monitors", "mcc-b"],
    ["pm-03", "monitors", "swg-01"],
  );
  for (const pm of ["pm-01", "pm-02", "pm-03"]) r.push([pm, "connected_to", "gw-03"]);
  const gwOf: Record<string, string> = {
    "env-01": "gw-01",
    "env-02": "gw-01",
    "env-03": "gw-01",
    "env-05": "gw-01",
    "env-04": "gw-02",
    "env-07": "gw-02",
    "env-08": "gw-02",
    "env-06": "gw-03",
    "env-09": "gw-03",
    "env-10": "gw-03",
    "env-11": "gw-03",
  };
  for (const [s, g] of Object.entries(gwOf)) r.push([s, "connected_to", g]);
  // Climate control.
  r.push(["hvac-01", "located_in", "zone-sto"], ["hvac-02", "located_in", "zone-pck"]);
  return r;
}

/** Editor commands that build the demo twin (and configure the simulator). */
/** Zones first, then delivery devices (referenced as `via`), then everything else. */
function orderedEntities(): E[] {
  const all = demoEntities();
  const vias = new Set(
    all.flatMap((e) => (e.streams ?? []).flatMap((s) => (typeof s === "string" ? [] : [s[1]]))),
  );
  const rank = (e: E) => (e.kind === "zone" ? 0 : vias.has(e.id) ? 1 : 2);
  return all
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i)
    .map((x) => x.e);
}

function streamsOf(e: E): StreamDef[] {
  return (e.streams ?? []).map((s) => {
    const [metric, via] = typeof s === "string" ? [s, null] : s;
    return { streamId: `${e.id}.${metric}`, metric, via };
  });
}

/** The demo twin as an in-memory model (for the Node publisher, which has no ledger). */
export function demoModel(): TwinModel {
  const entities = new Map<string, TwinEntity>();
  for (const e of orderedEntities()) {
    entities.set(e.id, {
      id: e.id,
      kind: e.kind,
      name: e.name,
      tag: e.tag,
      zoneId: e.zone,
      position: { x: m(e.x), y: m(e.y ?? 0), z: m(e.z) },
      rotationDeg: e.rot ?? 0,
      model: KINDS[e.kind].model,
      criticality: e.crit ?? "low",
      props: e.props ?? {},
      streams: streamsOf(e),
      physicalAssetId: null,
      retired: false,
      conflicts: [],
      warnings: [],
      assertion: null,
      history: [],
      definedBy: "demo",
    });
  }
  const edges = demoRelationships().map(([src, rel, dst]) => ({
    id: relationshipId(src, rel, dst),
    src,
    rel,
    dst,
  }));
  const streams = new Map<string, StreamInfo>();
  for (const e of entities.values())
    for (const s of e.streams) streams.set(s.streamId, { ...s, entityId: e.id });
  return { entities, edges, hiddenEdges: [], streams };
}

export function demoCommands(epochMs: number, seed = DEMO_SEED): TwinCommand[] {
  const out: TwinCommand[] = [
    { op: "sim.configure", simId: "sim-main", seed, epochMs, periodMs: 1000 },
  ];
  for (const e of orderedEntities()) {
    const streams = streamsOf(e);
    out.push({
      op: "entity.define",
      entityId: e.id,
      kind: e.kind,
      name: e.name,
      tag: e.tag,
      zoneId: e.zone,
      position: { x: m(e.x), y: m(e.y ?? 0), z: m(e.z) },
      rotationDeg: e.rot ?? 0,
      model: KINDS[e.kind].model,
      criticality: e.crit ?? "low",
      props: e.props ?? {},
      streams,
      physicalAssetId: null,
    });
  }
  for (const [src, rel, dst] of demoRelationships())
    out.push({ op: "relationship.define", src, rel, dst });
  return out;
}

/** Equipment worth a FieldOps asset record (linked through `physicalAssetId`). */
export const DEMO_PHYSICAL_ASSETS = [
  "srt-01",
  "pal-01",
  "dr-01",
  "dr-02",
  "dr-03",
  "dr-04",
  "mcc-a",
  "mcc-b",
  "swg-01",
  "tx-01",
  "hvac-01",
  "hvac-02",
  "cmp-01",
  "ups-01",
] as const;
