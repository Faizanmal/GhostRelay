/**
 * Builds apps/web/public/twin/models/warehouse-kit.glb and manifest.json from the procedural models.
 *   node src/build.ts           write the kit and manifest
 *   node src/build.ts --check   rebuild in memory and fail if the committed files differ (reproducibility)
 *
 * Pipeline: author (ModelBuilder) → glTF document → dedup → weld → meshopt (reorder + quantize +
 * EXT_meshopt_compression). Blender is not used in this release (not installed on the build machine; see
 * docs/blockers.md); hand-modeled .glb files can be added to `sources/` and pass through the same steps.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Document, NodeIO, type Material } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { MATERIALS, type MaterialName } from "./geometry.ts";
import { MODELS } from "./models.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const OUT_DIR = join(ROOT, "apps", "web", "public", "twin", "models");
const SOURCES = join(HERE, "..", "sources");
const GLB = join(OUT_DIR, "warehouse-kit.glb");
const MANIFEST = join(OUT_DIR, "manifest.json");
const check = process.argv.includes("--check");

interface ModelInfo {
  key: string;
  triangles: number;
  vertices: number;
  primitives: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  source: string;
  license: string;
}

function buildDocument(): { doc: Document; models: ModelInfo[] } {
  const doc = new Document();
  doc.createBuffer();
  const buffer = doc.getRoot().listBuffers()[0];
  const scene = doc.createScene("warehouse-kit");
  const materials = new Map<MaterialName, Material>();
  const material = (name: MaterialName) => {
    let m = materials.get(name);
    if (!m) {
      const def = MATERIALS[name];
      m = doc
        .createMaterial(name)
        .setBaseColorFactor([def.color[0], def.color[1], def.color[2], 1])
        .setMetallicFactor(def.metallic)
        .setRoughnessFactor(def.roughness);
      materials.set(name, m);
    }
    return m;
  };
  const models: ModelInfo[] = [];
  for (const key of Object.keys(MODELS).sort()) {
    const factory = MODELS[key];
    if (!factory) continue;
    const builder = factory();
    const mesh = doc.createMesh(key);
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    let vertices = 0;
    for (const [name, part] of [...builder.parts.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      for (let i = 0; i < part.positions.length; i++) {
        const axis = i % 3;
        const v = part.positions[i] ?? 0;
        min[axis] = Math.min(min[axis] ?? v, v);
        max[axis] = Math.max(max[axis] ?? v, v);
      }
      vertices += part.positions.length / 3;
      const position = doc
        .createAccessor()
        .setType("VEC3")
        .setArray(new Float32Array(part.positions))
        .setBuffer(buffer ?? null);
      const normal = doc
        .createAccessor()
        .setType("VEC3")
        .setArray(new Float32Array(part.normals))
        .setBuffer(buffer ?? null);
      const indices = doc
        .createAccessor()
        .setType("SCALAR")
        .setArray(new Uint32Array(part.indices))
        .setBuffer(buffer ?? null);
      mesh.addPrimitive(
        doc
          .createPrimitive()
          .setAttribute("POSITION", position)
          .setAttribute("NORMAL", normal)
          .setIndices(indices)
          .setMaterial(material(name)),
      );
    }
    scene.addChild(doc.createNode(key).setMesh(mesh));
    const round = (v: number) => Math.round(v * 1000) / 1000;
    models.push({
      key,
      triangles: builder.triangles(),
      vertices,
      primitives: builder.parts.size,
      bounds: {
        min: [round(min[0]), round(min[1]), round(min[2])],
        max: [round(max[0]), round(max[1]), round(max[2])],
      },
      source: "packages/twin-assets/src/models.ts (procedural, original)",
      license: "MIT (GhostRelay repository license)",
    });
  }
  return { doc, models };
}

async function main(): Promise<void> {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    "meshopt.encoder": MeshoptEncoder,
    "meshopt.decoder": MeshoptDecoder,
  });
  if (existsSync(SOURCES) && readdirSync(SOURCES).some((f) => f.endsWith(".glb")))
    throw new Error(
      "sources/*.glb found: add a license entry in docs/assets/licenses.md and extend build.ts before using external models",
    );
  const { doc, models } = buildDocument();
  const unoptimized = await io.writeBinary(doc);
  await doc.transform(dedup(), weld(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  const optimized = await io.writeBinary(doc);
  const sha256 = createHash("sha256").update(optimized).digest("hex");
  const manifest = {
    file: "warehouse-kit.glb",
    generator: "packages/twin-assets (glTF-Transform 4.5.1, meshoptimizer 1.3.0)",
    pipeline: [
      "dedup",
      "weld",
      "meshopt (reorder, quantize: KHR_mesh_quantization, EXT_meshopt_compression level medium)",
    ],
    bytes: optimized.byteLength,
    unoptimizedBytes: unoptimized.byteLength,
    sha256,
    license: "MIT. Original geometry authored in this repository; no third-party assets.",
    triangles: models.reduce((n, m) => n + m.triangles, 0),
    models,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  if (check) {
    const committed = existsSync(GLB)
      ? createHash("sha256").update(readFileSync(GLB)).digest("hex")
      : "missing";
    const committedManifest = existsSync(MANIFEST) ? readFileSync(MANIFEST, "utf8") : "missing";
    if (committed !== sha256 || committedManifest !== manifestText) {
      console.error(
        `asset check FAILED: rebuilt ${sha256}, committed ${committed}. Run pnpm --filter @ghostrelay/twin-assets build:assets`,
      );
      process.exit(1);
    }
    console.log(
      `asset check passed: ${String(models.length)} models, ${String(manifest.triangles)} triangles, ${String(optimized.byteLength)} bytes (unoptimized ${String(unoptimized.byteLength)}), sha256 ${sha256}`,
    );
    return;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(GLB, optimized);
  writeFileSync(MANIFEST, manifestText);
  console.log(
    `wrote ${GLB}: ${String(models.length)} models, ${String(manifest.triangles)} triangles, ${String(optimized.byteLength)} bytes (unoptimized ${String(unoptimized.byteLength)})`,
  );
}

await main();
