/**
 * Original procedural models for the TwinForge warehouse kit. Every model is authored here (no third-party
 * geometry), MIT licensed with the repository. Dimensions are plausible real-world sizes in metres; the
 * origin is the footprint center on the floor, front faces +Z.
 */
import { ModelBuilder } from "./geometry.ts";

export type ModelFactory = () => ModelBuilder;

function rack(): ModelBuilder {
  const b = new ModelBuilder();
  const len = 8.1;
  const depth = 1.1;
  const h = 6;
  for (const x of [-len / 2, -len / 6, len / 6, len / 2]) {
    for (const z of [-depth / 2 + 0.04, depth / 2 - 0.04])
      b.box("steel", x, h / 2, z, 0.08, h, 0.08);
    for (let y = 0.6; y < h; y += 1.2) b.box("steel", x, y, 0, 0.04, 0.04, depth - 0.1); // frame bracing
  }
  const levels = [0.15, 1.35, 2.55, 3.75, 4.95];
  levels.forEach((y, li) => {
    for (const z of [-depth / 2 + 0.05, depth / 2 - 0.05]) b.box("beam", 0, y, z, len, 0.12, 0.06);
    for (let bay = 0; bay < 3; bay++) {
      const cx = -len / 3 + (bay * len) / 3;
      // Deterministic, varied loads: some bays empty, carton stacks of different heights.
      const pattern = (li * 7 + bay * 3) % 5;
      if (pattern === 4) continue;
      for (const px of [-0.65, 0.65]) {
        b.box("wood", cx + px, y + 0.13, 0, 1.2, 0.14, 0.95);
        const hgt = 0.5 + ((pattern + (px > 0 ? 1 : 0)) % 3) * 0.2;
        b.box(pattern === 2 ? "white" : "carton", cx + px, y + 0.2 + hgt / 2, 0, 1.1, hgt, 0.9);
      }
    }
  });
  return b;
}

function conveyor(): ModelBuilder {
  const b = new ModelBuilder();
  const len = 6;
  b.box("frame", 0, 0.72, 0.47, len, 0.16, 0.05).box("frame", 0, 0.72, -0.47, len, 0.16, 0.05);
  b.box("belt", 0, 0.79, 0, len - 0.1, 0.03, 0.88);
  for (const x of [-len / 2 + 0.05, len / 2 - 0.05])
    b.cylinder("panel", x, 0.74, 0, 0.07, 0.9, "z", 12);
  for (const x of [-2.4, -0.8, 0.8, 2.4]) {
    for (const z of [-0.42, 0.42]) b.box("frame", x, 0.33, z, 0.06, 0.66, 0.06);
    b.box("frame", x, 0.18, 0, 0.05, 0.05, 0.84);
  }
  b.box("safety", 0, 0.83, 0.5, len, 0.04, 0.02).box("safety", 0, 0.83, -0.5, len, 0.04, 0.02);
  return b;
}

function sorter(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("frame", 0, 0.45, 0, 8, 0.9, 1.6);
  b.box("belt", 0, 0.93, 0, 7.8, 0.06, 1.3);
  for (let i = 0; i < 13; i++)
    b.box(i % 2 ? "safety" : "panel", -3.6 + i * 0.6, 0.99, 0, 0.5, 0.06, 1.1);
  for (const x of [-3, -1, 1, 3])
    b.box("frame", x, 0.6, 1.4, 0.8, 0.08, 1.2, 0).box("panel", x, 0.65, 2.1, 0.9, 0.6, 0.3);
  b.box("dark", 4.4, 1.1, 0, 0.6, 2.2, 1.2); // control cabinet
  b.box("green", 4.71, 1.6, 0, 0.02, 0.3, 0.3);
  return b;
}

function drive(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("frame", 0, 0.08, 0, 1.0, 0.16, 0.55);
  b.cylinder("steel", -0.15, 0.42, 0, 0.22, 0.55, "x", 18);
  for (let i = 0; i < 6; i++) b.box("steel", -0.15, 0.42, 0, 0.5, 0.48 - i * 0.02, 0.02 + i * 0.08); // cooling fins
  b.box("dark", 0.3, 0.38, 0, 0.32, 0.46, 0.42); // gearbox
  b.cylinder("panel", 0.5, 0.38, 0, 0.05, 0.16, "x", 10);
  b.box("dark", -0.15, 0.7, 0, 0.18, 0.1, 0.16); // terminal box
  return b;
}

function palletizer(): ModelBuilder {
  const b = new ModelBuilder();
  for (const [x, z] of [
    [-2, -2],
    [2, -2],
    [-2, 2],
    [2, 2],
  ] as const)
    b.box("safety", x, 1.1, z, 0.08, 2.2, 0.08);
  for (const z of [-2, 2])
    b.box("safety", 0, 2.2, z, 4, 0.06, 0.06).box("glass", 0, 1.2, z, 4, 1.8, 0.02);
  b.box("safety", -2, 2.2, 0, 0.06, 0.06, 4).box("glass", -2, 1.2, 0, 0.02, 1.8, 4);
  b.cylinder("dark", 0, 0.25, 0, 0.45, 0.5, "y", 20);
  b.cylinder("beam", 0, 0.9, 0, 0.25, 0.8, "y", 16);
  b.box("beam", 0.5, 1.45, 0, 1.3, 0.25, 0.25);
  b.box("beam", 1.15, 1.1, 0, 0.18, 0.8, 0.18);
  b.box("dark", 1.15, 0.65, 0, 0.5, 0.1, 0.5);
  b.box("wood", -1.1, 0.07, 1.1, 1.2, 0.14, 1.0).box("carton", -1.1, 0.5, 1.1, 1.1, 0.72, 0.9);
  return b;
}

function compressor(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("green", 0, 0.9, 0, 2.0, 1.8, 1.1);
  b.box("dark", 0.7, 1.2, 0.56, 0.4, 0.4, 0.02);
  b.cylinder("frame", -0.2, 0.55, -1.0, 0.45, 1.8, "x", 20);
  b.box("frame", -0.2, 0.05, -1.0, 1.6, 0.1, 0.6);
  return b;
}

function hvac(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("panel", 0, 1.25, 0, 3.2, 2.5, 1.8);
  for (const x of [-0.8, 0.8])
    b.cylinder("dark", x, 2.55, 0, 0.6, 0.1, "y", 20).cylinder(
      "frame",
      x,
      2.62,
      0,
      0.12,
      0.06,
      "y",
      10,
    );
  for (let i = 0; i < 8; i++) b.box("frame", -1.2 + i * 0.34, 1.0, 0.91, 0.04, 1.4, 0.02);
  b.box("frame", 1.62, 1.8, 0, 0.1, 0.6, 1.2); // duct connection
  return b;
}

function charger(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("panel", 0, 1.0, 0, 0.6, 1.2, 0.35).box("dark", 0, 1.3, 0.18, 0.3, 0.2, 0.02);
  b.box("green", 0, 1.05, 0.18, 0.06, 0.06, 0.02);
  b.box("dark", 0.2, 0.4, 0.15, 0.08, 0.5, 0.05); // cable
  b.box("safety", 0, 0.01, 0.8, 1.2, 0.01, 1.2); // floor marking
  return b;
}

function agv(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("safety", 0, 0.25, 0, 1.6, 0.3, 0.9);
  b.box("dark", 0, 0.42, 0, 1.5, 0.04, 0.8);
  for (const [x, z] of [
    [-0.6, -0.42],
    [0.6, -0.42],
    [-0.6, 0.42],
    [0.6, 0.42],
  ] as const)
    b.cylinder("belt", x, 0.1, z, 0.1, 0.08, "z", 12);
  b.box("dark", 0.75, 0.5, 0, 0.1, 0.2, 0.5).box("red", 0.81, 0.55, 0, 0.02, 0.06, 0.3);
  b.cylinder("glass", -0.6, 0.55, 0, 0.06, 0.2, "y", 10);
  return b;
}

function workbench(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("wood", 0, 0.9, 0, 2.0, 0.05, 0.8);
  for (const [x, z] of [
    [-0.95, -0.35],
    [0.95, -0.35],
    [-0.95, 0.35],
    [0.95, 0.35],
  ] as const)
    b.box("frame", x, 0.44, z, 0.05, 0.88, 0.05);
  b.box("frame", 0, 0.15, 0, 1.9, 0.03, 0.7);
  b.box("steel", 0, 1.5, -0.38, 2.0, 1.0, 0.03); // tool board
  b.box("dark", 0.75, 0.98, 0.2, 0.25, 0.12, 0.15); // vise
  b.box("red", -0.6, 0.98, 0.1, 0.4, 0.14, 0.2); // tool box
  return b;
}

function cabinet(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("steel", 0, 1.0, 0, 2.0, 2.0, 0.6);
  b.box("frame", 0, 1.0, 0.31, 0.02, 1.9, 0.01);
  for (const x of [-0.08, 0.08]) b.box("panel", x, 1.0, 0.32, 0.03, 0.25, 0.02);
  return b;
}

function feed(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("concrete", 0, 0.1, 0, 2.4, 0.2, 1.8);
  b.box("green", 0, 1.2, 0, 2.2, 2.0, 1.5);
  b.box("safety", 0, 1.6, 0.76, 0.3, 0.3, 0.01);
  for (const x of [-0.6, 0, 0.6]) b.cylinder("white", x, 2.4, 0, 0.06, 0.4, "y", 10);
  return b;
}

function switchgear(): ModelBuilder {
  const b = new ModelBuilder();
  for (let i = 0; i < 5; i++) {
    const x = -1.6 + i * 0.8;
    b.box("panel", x, 1.1, 0, 0.78, 2.2, 0.8);
    b.box("dark", x, 1.5, 0.41, 0.4, 0.3, 0.02).box("frame", x + 0.25, 1.0, 0.41, 0.04, 0.3, 0.03);
    b.box(i === 2 ? "red" : "green", x - 0.2, 1.9, 0.41, 0.05, 0.05, 0.02);
  }
  b.box("safety", 0, 0.005, 1.0, 4.0, 0.01, 0.8); // keep-clear zone
  return b;
}

function transformer(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("concrete", 0, 0.08, 0, 2.6, 0.16, 1.8);
  b.box("steel", 0, 1.1, 0, 1.8, 1.9, 1.1);
  for (let i = 0; i < 9; i++)
    b.box("steel", -0.8 + i * 0.2, 1.0, 0.65, 0.03, 1.5, 0.2).box(
      "steel",
      -0.8 + i * 0.2,
      1.0,
      -0.65,
      0.03,
      1.5,
      0.2,
    );
  for (const x of [-0.5, 0, 0.5]) b.cylinder("white", x, 2.25, 0, 0.07, 0.4, "y", 10);
  b.box("safety", 0, 1.4, 0.76, 0.3, 0.3, 0.01);
  return b;
}

function panel(): ModelBuilder {
  const b = new ModelBuilder();
  for (let i = 0; i < 4; i++) {
    const x = -1.2 + i * 0.8;
    b.box("panel", x, 1.1, 0, 0.78, 2.2, 0.6);
    for (let r = 0; r < 4; r++) b.box("frame", x, 0.5 + r * 0.45, 0.31, 0.6, 0.36, 0.02);
    b.box("green", x + 0.3, 2.0, 0.31, 0.04, 0.04, 0.02);
  }
  return b;
}

function panelSmall(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("panel", 0, 1.4, 0, 0.8, 1.2, 0.25);
  b.box("frame", 0.3, 1.4, 0.13, 0.03, 0.2, 0.02);
  b.box("safety", 0, 1.85, 0.13, 0.15, 0.15, 0.01);
  return b;
}

function ups(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("dark", 0, 0.95, 0, 1.2, 1.9, 0.8);
  b.box("glass", 0, 1.5, 0.41, 0.3, 0.15, 0.01);
  for (let i = 0; i < 6; i++) b.box("frame", 0, 0.3 + i * 0.12, 0.41, 0.9, 0.03, 0.01);
  return b;
}

function sensor(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("white", 0, 0, 0, 0.14, 0.2, 0.07).box("dark", 0, 0.03, 0.036, 0.08, 0.04, 0.005);
  b.cylinder("dark", 0.05, 0.16, 0, 0.006, 0.12, "y", 6);
  return b;
}

function sensorSmall(): ModelBuilder {
  return new ModelBuilder()
    .cylinder("white", 0, 0, 0, 0.035, 0.05, "y", 12)
    .cylinder("dark", 0, 0.03, 0, 0.012, 0.02, "y", 8);
}

function meter(): ModelBuilder {
  return new ModelBuilder()
    .box("white", 0, 0, 0, 0.22, 0.3, 0.1)
    .box("glass", 0, 0.06, 0.051, 0.15, 0.08, 0.005);
}

function gateway(): ModelBuilder {
  const b = new ModelBuilder().box("dark", 0, 0, 0, 0.32, 0.24, 0.09);
  for (const x of [-0.12, 0.12]) b.cylinder("dark", x, 0.22, 0, 0.008, 0.22, "y", 6);
  return b.box("green", 0.1, -0.05, 0.046, 0.03, 0.02, 0.005);
}

function accessPoint(): ModelBuilder {
  return new ModelBuilder()
    .cylinder("white", 0, 0, 0, 0.13, 0.04, "y", 18)
    .cylinder("glass", 0, -0.022, 0, 0.03, 0.005, "y", 10);
}

function dockDoor(): ModelBuilder {
  const b = new ModelBuilder();
  // Front faces +Z (into the building after rotation).
  for (let i = 0; i < 7; i++)
    b.box(i % 2 ? "panel" : "white", 0, 0.3 + i * 0.57, 0, 3.4, 0.55, 0.06);
  for (const x of [-1.85, 1.85]) b.box("safety", x, 2.1, 0.05, 0.25, 4.2, 0.1);
  b.box("dark", 0, 4.35, 0.1, 3.9, 0.3, 0.3);
  b.box("frame", 0, 0.02, 1.0, 2.2, 0.04, 2.0); // dock leveler
  for (const x of [-1.3, 1.3]) b.box("belt", x, 0.9, 0.1, 0.3, 0.4, 0.15); // bumpers
  return b;
}

function gate(): ModelBuilder {
  const b = new ModelBuilder();
  for (const x of [-0.6, 0.6])
    b.box("frame", x, 0.5, 0, 0.18, 1.0, 1.2).box("glass", x, 1.0, 0.3, 0.12, 0.02, 0.1);
  b.box("frame", 0, 0.9, 0, 1.0, 0.04, 0.04);
  b.box("safety", 0, 0.005, 0, 1.6, 0.01, 1.6);
  return b;
}

function exitDoor(): ModelBuilder {
  const b = new ModelBuilder();
  b.box("frame", 0, 1.1, 0, 1.2, 2.2, 0.08);
  b.box("panel", 0, 1.05, 0.03, 1.0, 2.05, 0.04);
  b.box("frame", 0, 1.0, 0.07, 0.8, 0.04, 0.05); // push bar
  b.box("green", 0, 2.45, 0.05, 0.45, 0.18, 0.06).box("white", 0, 2.45, 0.081, 0.3, 0.08, 0.005);
  return b;
}

/** Building shell: cutaway walls (3 m), columns on a 10 m grid, roof trusses. Origin at the building center. */
function shell(): ModelBuilder {
  const b = new ModelBuilder();
  const [w, d, h] = [80, 50, 10];
  const wallH = 3;
  b.box("concrete", 0, wallH / 2, -d / 2, w, wallH, 0.3).box(
    "concrete",
    0,
    wallH / 2,
    d / 2,
    w,
    wallH,
    0.3,
  );
  b.box("concrete", -w / 2, wallH / 2, 0, 0.3, wallH, d).box(
    "concrete",
    w / 2,
    wallH / 2,
    0,
    0.3,
    wallH,
    d,
  );
  for (let x = -w / 2; x <= w / 2; x += 10) {
    for (let z = -d / 2; z <= d / 2; z += 25) b.box("steel", x, h / 2, z, 0.4, h, 0.4);
    b.box("frame", x, h, 0, 0.25, 0.5, d); // truss chord
  }
  for (let z = -d / 2; z <= d / 2; z += 12.5) b.box("frame", 0, h + 0.2, z, w, 0.15, 0.15); // purlins
  // Interior partitions for the electrical room and maintenance bay (2.4 m).
  b.box("concrete", 16, 1.2, -12.5, 0.2, 2.4, 25)
    .box("concrete", 28, 1.2, -11, 24, 2.4, 0.2)
    .box("concrete", 28, 1.2, 0, 24, 2.4, 0.2);
  return b;
}

export const MODELS: Record<string, ModelFactory> = {
  rack,
  conveyor,
  sorter,
  drive,
  palletizer,
  compressor,
  hvac,
  charger,
  agv,
  workbench,
  cabinet,
  feed,
  switchgear,
  transformer,
  panel,
  panel_small: panelSmall,
  ups,
  sensor,
  sensor_small: sensorSmall,
  meter,
  gateway,
  ap: accessPoint,
  dock_door: dockDoor,
  gate,
  exit: exitDoor,
  shell,
};
